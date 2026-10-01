import { loadEnvFile } from 'node:process'
import { neon } from '@neondatabase/serverless'

if (!process.env.DATABASE_URL) {
  try { loadEnvFile('.dev.vars') } catch { /* Use the injected production binding. */ }
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL unavailable')
const sql = neon(process.env.DATABASE_URL)

const [identity] = await sql`select current_user as role_name,current_database() as database_name`
console.log(`db_identity=${identity.role_name};database=${identity.database_name}`)
const [journal] = await sql`select count(*)::int as entries,coalesce(max(id),0)::int as max_id from drizzle.__drizzle_migrations`
console.log(`migration_entries=${journal.entries};max_id=${journal.max_id}`)
const counts = await sql`
  select 'affiliate_orders' as table_name,count(*)::int as row_count from public.affiliate_orders
  union all select 'cashback_claims',count(*)::int from public.cashback_claims
  union all select 'cashback_items',count(*)::int from public.cashback_items
  union all select 'funding_batches',count(*)::int from public.funding_batches
  union all select 'funding_batch_items',count(*)::int from public.funding_batch_items
  union all select 'financial_conflicts_open_acknowledged',count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts where review_status in ('open','acknowledged')
  union all select 'withdrawal_requests',count(*)::int from public.withdrawal_requests
  union all select 'withdrawal_mappings',count(*)::int from public.withdrawal_request_items
  union all select 'withdrawal_allocations',count(*)::int from public.withdrawal_payout_allocations
`
for (const row of counts) console.log(`count.${row.table_name}=${row.row_count}`)
const states = await sql`select state,count(*)::int as row_count from public.cashback_items group by state order by state`
for (const row of states) console.log(`cashback_state.${row.state}=${row.row_count}`)
const methods = await sql`select id,code,display_name,enabled,payout_currency,display_order,minimum_allocation_usd::text,maximum_allocation_usd::text,destination_type,customer_instructions,admin_instructions,updated_at from public.withdrawal_payment_methods order by display_order,id`
for (const row of methods) console.log(`payment_method=${JSON.stringify(row)}`)
const grants = await sql`
  select has_table_privilege('admin_actions','public.withdrawal_payment_methods','INSERT,UPDATE,DELETE') as admin_method_dml,
    has_table_privilege('admin_readonly','public.withdrawal_payment_methods','SELECT') as readonly_method_select,
    has_table_privilege('admin_readonly','public.withdrawal_payment_methods','INSERT,UPDATE,DELETE') as readonly_method_dml,
    has_table_privilege('admin_actions','public.withdrawal_payment_methods','DELETE') as admin_method_delete,
    has_table_privilege('bot_replacement_actions','public.withdrawal_payment_methods','INSERT,UPDATE,DELETE') as bot_method_dml
`
for (const [name,value] of Object.entries(grants[0])) console.log(`privilege.${name}=${value}`)
