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
const [withdrawals, users, methods, allocations, privileges] = await Promise.all([
  sql`select count(*)::integer as count from withdrawal_requests`,
  sql`select count(*)::integer as count from users`,
  sql`select count(*)::integer as total,
    count(*) filter (where enabled)::integer as enabled
    from withdrawal_payment_methods`,
  sql`select count(*)::integer as count from withdrawal_payout_allocations`,
  sql`select
    has_table_privilege('admin_readonly','public.withdrawal_payment_methods','SELECT') as readonly_catalog_select,
    has_table_privilege('admin_readonly','public.withdrawal_payment_methods','INSERT,UPDATE,DELETE,TRUNCATE') as readonly_catalog_mutate,
    has_table_privilege('admin_actions','public.withdrawal_payment_methods','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as actions_direct_catalog,
    has_table_privilege('admin_actions','public.withdrawal_payout_allocations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as actions_direct_allocations,
    has_function_privilege('admin_actions','admin_actions_api.configure_withdrawal_method(text,integer,text,text,text,integer,numeric,numeric,text,text,text,text,text,text,text,text,text)','EXECUTE') as actions_configure_execute,
    has_function_privilege('public','admin_actions_api.configure_withdrawal_method(text,integer,text,text,text,integer,numeric,numeric,text,text,text,text,text,text,text,text,text)','EXECUTE') as public_configure_execute`,
])
console.log('admin_db_connection_ok=true')
console.log(`withdrawal_count=${withdrawals[0]?.count ?? 'unavailable'}`)
console.log(`users_count_query_ok=${Number.isInteger(users[0]?.count)}`)
console.log(`payment_method_total=${methods[0]?.total ?? 'unavailable'}`)
console.log(`payment_method_enabled=${methods[0]?.enabled ?? 'unavailable'}`)
console.log(`allocation_count=${allocations[0]?.count ?? 'unavailable'}`)
console.log(`admin_readonly_catalog_select=${privileges[0]?.readonly_catalog_select === true}`)
console.log(`admin_readonly_catalog_mutation_denied=${privileges[0]?.readonly_catalog_mutate === false}`)
console.log(`admin_actions_direct_catalog_denied=${privileges[0]?.actions_direct_catalog === false}`)
console.log(`admin_actions_direct_allocations_denied=${privileges[0]?.actions_direct_allocations === false}`)
console.log(`admin_actions_configure_execute=${privileges[0]?.actions_configure_execute === true}`)
console.log(`public_configure_execute_denied=${privileges[0]?.public_configure_execute === false}`)
