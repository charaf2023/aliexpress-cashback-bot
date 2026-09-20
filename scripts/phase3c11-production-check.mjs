import fs from 'node:fs'
import { neon } from '@neondatabase/serverless'

const raw = fs.readFileSync('.dev.vars', 'utf8')
const match = raw.match(/^DATABASE_URL\s*=\s*(.+)$/m)
if (!match?.[1]) throw new Error('DATABASE_URL is unavailable.')
let connectionString = match[1].trim()
if ((connectionString.startsWith('"') && connectionString.endsWith('"'))
  || (connectionString.startsWith("'") && connectionString.endsWith("'"))) {
  connectionString = connectionString.slice(1, -1)
}
const sql = neon(connectionString)
const registry = await sql`select
  to_regclass('admin_actions_api.withdrawal_allocation_payouts') is not null as evidence_table_exists,
  to_regprocedure('admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)') is not null as reveal_function_exists`
if (registry[0]?.evidence_table_exists !== true || registry[0]?.reveal_function_exists !== true) {
  const journal = await sql`select count(*)::integer as applied,
    max(created_at)::text as latest_created_at from drizzle.__drizzle_migrations`
  console.log('admin_db_connection_ok=true')
  console.log(`evidence_table_exists=${registry[0]?.evidence_table_exists === true}`)
  console.log(`reveal_function_exists=${registry[0]?.reveal_function_exists === true}`)
  console.log(`drizzle_applied_migration_count=${journal[0]?.applied ?? 'unavailable'}`)
  console.log(`drizzle_latest_created_at=${journal[0]?.latest_created_at ?? 'unavailable'}`)
  process.exit(2)
}
const [counts, privileges, routine] = await Promise.all([
  sql`select
    (select count(*)::integer from withdrawal_requests) as withdrawals,
    (select count(*)::integer from withdrawal_payout_allocations) as allocations,
    (select count(*)::integer from admin_actions_api.withdrawal_allocation_payouts) as evidence`,
  sql`select
    has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_payouts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as readonly_base_evidence,
    has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_payout_safe','SELECT') as readonly_safe_evidence,
    has_table_privilege('admin_actions','admin_actions_api.withdrawal_allocation_payouts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as actions_direct_evidence,
    has_table_privilege('admin_actions','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') as actions_direct_allocations,
    has_function_privilege('admin_actions','admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)','EXECUTE') as actions_reveal_execute,
    has_function_privilege('public','admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)','EXECUTE') as public_reveal_execute`,
  sql`select r.rolname as owner, p.prosecdef,
      p.proconfig @> array['search_path=pg_catalog, admin_actions_api']::text[] as safe_search_path
    from pg_proc p join pg_roles r on r.oid=p.proowner
    where p.oid='admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)'::regprocedure`,
])
console.log('admin_db_connection_ok=true')
console.log(`withdrawal_count=${counts[0]?.withdrawals ?? 'unavailable'}`)
console.log(`allocation_count=${counts[0]?.allocations ?? 'unavailable'}`)
console.log(`allocation_evidence_count=${counts[0]?.evidence ?? 'unavailable'}`)
console.log(`admin_readonly_base_evidence_denied=${privileges[0]?.readonly_base_evidence === false}`)
console.log(`admin_readonly_safe_evidence_select=${privileges[0]?.readonly_safe_evidence === true}`)
console.log(`admin_actions_direct_evidence_denied=${privileges[0]?.actions_direct_evidence === false}`)
console.log(`admin_actions_direct_allocations_denied=${privileges[0]?.actions_direct_allocations === false}`)
console.log(`admin_actions_reveal_execute=${privileges[0]?.actions_reveal_execute === true}`)
console.log(`public_reveal_execute_denied=${privileges[0]?.public_reveal_execute === false}`)
console.log(`reveal_owner_is_executor=${routine[0]?.owner === 'admin_action_executor'}`)
console.log(`reveal_security_definer=${routine[0]?.prosecdef === true}`)
console.log(`reveal_safe_search_path=${routine[0]?.safe_search_path === true}`)
