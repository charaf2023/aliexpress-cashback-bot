import fs from 'node:fs'
import { neon } from '@neondatabase/serverless'
const raw = fs.readFileSync('.dev.vars', 'utf8')
const match = raw.match(/^DATABASE_URL\s*=\s*(.+)$/m)
if (!match?.[1]) throw new Error('DATABASE_URL is unavailable.')
const connectionString = match[1].trim().replace(/^['"]|['"]$/g, '')
const sql = neon(connectionString)
const signature = 'admin_actions_api.retry_failed_allocation(integer,integer,text,text,text,text,text,text,boolean)'
const [registry, counts, privileges, routine, view] = await Promise.all([
  sql`select to_regprocedure(${signature}) is not null as function_exists`,
  sql`select (select count(*)::integer from withdrawal_requests) withdrawals, (select count(*)::integer from withdrawal_payout_allocations) allocations, (select count(*)::integer from admin_actions_api.withdrawal_allocation_payouts) payouts, (select count(*)::integer from admin_actions_api.withdrawal_allocation_failure_events) failures`,
  sql`select has_table_privilege('admin_readonly','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') readonly_allocation_dml, has_table_privilege('admin_actions','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') actions_allocation_dml, has_function_privilege('admin_actions',${signature},'EXECUTE') actions_execute, has_function_privilege('public',${signature},'EXECUTE') public_execute`,
  sql`select r.rolname owner, p.prosecdef, p.proconfig @> array['search_path=pg_catalog, admin_actions_api']::text[] safe_search_path from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure(${signature})`,
  sql`select position('withdrawal.allocation.retry_failed' in pg_get_viewdef('admin_actions_api.withdrawal_action_audit_safe'::regclass,true)) > 0 retry_audit_visible`,
])
console.log(`admin_db_connection_ok=true`)
console.log(`retry_failed_allocation_function_exists=${registry[0]?.function_exists === true}`)
console.log(`withdrawal_count=${counts[0]?.withdrawals ?? 0}`)
console.log(`allocation_count=${counts[0]?.allocations ?? 0}`)
console.log(`allocation_payout_count=${counts[0]?.payouts ?? 0}`)
console.log(`allocation_failure_count=${counts[0]?.failures ?? 0}`)
console.log(`admin_readonly_allocation_dml_denied=${privileges[0]?.readonly_allocation_dml === false}`)
console.log(`admin_actions_direct_allocation_dml_denied=${privileges[0]?.actions_allocation_dml === false}`)
console.log(`admin_actions_function_execute=${privileges[0]?.actions_execute === true}`)
console.log(`public_function_execute_denied=${privileges[0]?.public_execute === false}`)
console.log(`function_owner_is_executor=${routine[0]?.owner === 'admin_action_executor'}`)
console.log(`function_security_definer=${routine[0]?.prosecdef === true}`)
console.log(`function_safe_search_path=${routine[0]?.safe_search_path === true}`)
console.log(`retry_audit_visible=${view[0]?.retry_audit_visible === true}`)
