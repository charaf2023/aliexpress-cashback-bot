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
const signature = 'admin_actions_api.mark_allocation_failed(integer,integer,text,text,text,text,text,text,text,boolean)'
const registry = await sql`select to_regprocedure(${signature}) is not null as function_exists`
if (registry[0]?.function_exists !== true) {
  console.log('admin_db_connection_ok=true')
  console.log('mark_allocation_failed_function_exists=false')
  process.exit(2)
}
const [counts, privileges, routine, views, executor] = await Promise.all([
  sql`select
    (select count(*)::integer from withdrawal_requests) as withdrawals,
    (select count(*)::integer from withdrawal_payout_allocations) as allocations,
    (select count(*)::integer from admin_actions_api.withdrawal_allocation_payouts) as payouts,
    (select count(*)::integer from admin_actions_api.withdrawal_allocation_failure_events) as failures`,
  sql`select
    has_table_privilege('admin_readonly','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') as readonly_allocation_dml,
    has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_failure_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as readonly_failure_base,
    has_table_privilege('admin_actions','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') as actions_allocation_dml,
    has_table_privilege('admin_actions','admin_actions_api.withdrawal_allocation_failure_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as actions_failure_access,
    has_function_privilege('admin_actions',${signature},'EXECUTE') as actions_execute,
    has_function_privilege('public',${signature},'EXECUTE') as public_execute`,
  sql`select r.rolname as owner, p.prosecdef,
      p.proconfig @> array['search_path=pg_catalog, admin_actions_api']::text[] as safe_search_path
    from pg_proc p join pg_roles r on r.oid=p.proowner
    where p.oid=to_regprocedure(${signature})`,
  sql`select
    has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_failure_safe','SELECT') as readonly_safe_failure,
    position('withdrawal.allocation.mark_failed' in
      pg_get_viewdef('admin_actions_api.withdrawal_action_audit_safe'::regclass, true)) > 0
      as failure_audit_visible`,
  sql`select
    has_column_privilege('admin_action_executor','public.withdrawal_payout_allocations','state','UPDATE') as state_update,
    has_column_privilege('admin_action_executor','public.withdrawal_payout_allocations','failed_at','UPDATE') as failed_at_update,
    has_table_privilege('admin_action_executor','public.withdrawal_requests','UPDATE,INSERT,DELETE,TRUNCATE') as parent_dml,
    has_table_privilege('admin_action_executor','public.cashback_items','UPDATE,INSERT,DELETE,TRUNCATE') as cashback_dml`,
])
console.log('admin_db_connection_ok=true')
console.log(`withdrawal_count=${counts[0]?.withdrawals ?? 'unavailable'}`)
console.log(`allocation_count=${counts[0]?.allocations ?? 'unavailable'}`)
console.log(`allocation_payout_count=${counts[0]?.payouts ?? 'unavailable'}`)
console.log(`allocation_failure_count=${counts[0]?.failures ?? 'unavailable'}`)
console.log(`admin_readonly_allocation_dml_denied=${privileges[0]?.readonly_allocation_dml === false}`)
console.log(`admin_readonly_base_failure_denied=${privileges[0]?.readonly_failure_base === false}`)
console.log(`admin_actions_direct_allocation_dml_denied=${privileges[0]?.actions_allocation_dml === false}`)
console.log(`admin_actions_direct_failure_denied=${privileges[0]?.actions_failure_access === false}`)
console.log(`admin_actions_function_execute=${privileges[0]?.actions_execute === true}`)
console.log(`public_function_execute_denied=${privileges[0]?.public_execute === false}`)
console.log(`function_owner_is_executor=${routine[0]?.owner === 'admin_action_executor'}`)
console.log(`function_security_definer=${routine[0]?.prosecdef === true}`)
console.log(`function_safe_search_path=${routine[0]?.safe_search_path === true}`)
console.log(`admin_readonly_safe_failure_select=${views[0]?.readonly_safe_failure === true}`)
console.log(`failure_audit_visible=${views[0]?.failure_audit_visible === true}`)
console.log(`executor_allocation_state_update=${executor[0]?.state_update === true}`)
console.log(`executor_allocation_failed_at_update=${executor[0]?.failed_at_update === true}`)
console.log(`executor_parent_direct_dml_denied=${executor[0]?.parent_dml === false}`)
console.log(`executor_cashback_direct_dml_denied=${executor[0]?.cashback_dml === false}`)
