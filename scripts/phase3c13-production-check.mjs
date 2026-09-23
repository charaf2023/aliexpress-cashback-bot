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
const signature = 'admin_actions_api.mark_mobile_allocation_paid(integer,integer,text,text,text,text,text,text,text,text,text,timestamp with time zone,text,text,boolean)'
const registry = await sql`select to_regprocedure(${signature}) is not null as function_exists`
if (registry[0]?.function_exists !== true) {
  console.log('admin_db_connection_ok=true')
  console.log('mark_mobile_paid_function_exists=false')
  process.exit(2)
}
const [counts, privileges, routine, views] = await Promise.all([
  sql`select
    (select count(*)::integer from withdrawal_requests) as withdrawals,
    (select count(*)::integer from withdrawal_payout_allocations) as allocations,
    (select count(*)::integer from admin_actions_api.withdrawal_allocation_payouts) as evidence`,
  sql`select
    has_table_privilege('admin_readonly','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') as readonly_allocation_dml,
    has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_payouts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as readonly_evidence_access,
    has_table_privilege('admin_actions','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') as actions_allocation_dml,
    has_table_privilege('admin_actions','admin_actions_api.withdrawal_allocation_payouts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as actions_evidence_access,
    has_function_privilege('admin_actions',${signature},'EXECUTE') as actions_execute,
    has_function_privilege('public',${signature},'EXECUTE') as public_execute`,
  sql`select r.rolname as owner, p.prosecdef,
      p.proconfig @> array['search_path=pg_catalog, admin_actions_api']::text[] as safe_search_path
    from pg_proc p join pg_roles r on r.oid=p.proowner
    where p.oid=to_regprocedure(${signature})`,
  sql`select
    has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_payout_safe','SELECT') as readonly_safe_evidence,
    exists(select 1 from information_schema.columns where table_schema='admin_actions_api'
      and table_name='withdrawal_allocation_payout_safe' and column_name='exchange_rate') as rate_visible,
    position('withdrawal.allocation.mark_paid_mobile' in
      pg_get_viewdef('admin_actions_api.withdrawal_action_audit_safe'::regclass, true)) > 0
      as mobile_audit_visible`,
])
console.log('admin_db_connection_ok=true')
console.log(`withdrawal_count=${counts[0]?.withdrawals ?? 'unavailable'}`)
console.log(`allocation_count=${counts[0]?.allocations ?? 'unavailable'}`)
console.log(`allocation_evidence_count=${counts[0]?.evidence ?? 'unavailable'}`)
console.log(`admin_readonly_allocation_dml_denied=${privileges[0]?.readonly_allocation_dml === false}`)
console.log(`admin_readonly_base_evidence_denied=${privileges[0]?.readonly_evidence_access === false}`)
console.log(`admin_actions_direct_allocation_dml_denied=${privileges[0]?.actions_allocation_dml === false}`)
console.log(`admin_actions_direct_evidence_denied=${privileges[0]?.actions_evidence_access === false}`)
console.log(`admin_actions_function_execute=${privileges[0]?.actions_execute === true}`)
console.log(`public_function_execute_denied=${privileges[0]?.public_execute === false}`)
console.log(`function_owner_is_executor=${routine[0]?.owner === 'admin_action_executor'}`)
console.log(`function_security_definer=${routine[0]?.prosecdef === true}`)
console.log(`function_safe_search_path=${routine[0]?.safe_search_path === true}`)
console.log(`admin_readonly_safe_evidence_select=${views[0]?.readonly_safe_evidence === true}`)
console.log(`safe_evidence_rate_fields_exist=${views[0]?.rate_visible === true}`)
console.log(`mobile_audit_visible=${views[0]?.mobile_audit_visible === true}`)
