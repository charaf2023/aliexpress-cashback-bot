import { loadEnvFile } from 'node:process'
import { neon } from '@neondatabase/serverless'

if (!process.env.DATABASE_URL) {
  try { loadEnvFile('.dev.vars') } catch { /* Use the injected production binding. */ }
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL unavailable')
const sql = neon(process.env.DATABASE_URL)

const [journal] = await sql`select count(*)::int as entries, coalesce(max(id),0)::int as max_id from drizzle.__drizzle_migrations`
console.log(`migration_entries=${journal.entries};max_id=${journal.max_id}`)

const counts = await sql`
  select 'affiliate_orders' as table_name, count(*)::int as row_count from public.affiliate_orders
  union all select 'cashback_claims', count(*)::int from public.cashback_claims
  union all select 'funding_batches', count(*)::int from public.funding_batches
  union all select 'funding_batch_items', count(*)::int from public.funding_batch_items
  union all select 'cashback_items', count(*)::int from public.cashback_items
  union all select 'withdrawal_requests', count(*)::int from public.withdrawal_requests
  union all select 'withdrawal_request_items', count(*)::int from public.withdrawal_request_items
  union all select 'open_or_acknowledged_financial_conflicts', count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts where review_status in ('open','acknowledged')
`
for (const row of counts) console.log(`count.${row.table_name}=${row.row_count}`)

const batchStates = await sql`select status, count(*)::int as row_count from public.funding_batches group by status order by status`
for (const row of batchStates) console.log(`funding_status.${row.status}=${row.row_count}`)
const cashbackStates = await sql`select state, count(*)::int as row_count from public.cashback_items group by state order by state`
for (const row of cashbackStates) console.log(`cashback_state.${row.state}=${row.row_count}`)
const currencies = await sql`select source_currency as currency, count(*)::int as row_count from public.cashback_items group by source_currency order by source_currency`
for (const row of currencies) console.log(`cashback_currency.${row.currency ?? 'NULL'}=${row.row_count}`)
const batchCurrencies = await sql`select currency, count(*)::int as row_count from public.funding_batches group by currency order by currency`
for (const row of batchCurrencies) console.log(`batch_currency.${row.currency}=${row.row_count}`)

const eligible = await sql`
  select source_currency as currency,count(*)::int as item_count,coalesce(sum(cashback_amount),0)::text as exact_total
  from public.cashback_items ci
  where state='settled_waiting_withdrawal' and source_currency is not null and cashback_amount>0
    and cashback_amount<'Infinity'::numeric and settled_at is not null and source_commission is not null
    and source_commission>=0 and source_commission<'Infinity'::numeric
    and cashback_amount=source_commission*customer_share_bps/10000
    and not exists(select 1 from public.funding_batch_items f where f.cashback_item_id=ci.id and f.reservation_state in ('active','funded'))
    and not exists(select 1 from public.withdrawal_request_items w where w.cashback_item_id=ci.id)
    and not exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts x where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged'))
  group by source_currency order by source_currency
`
for (const row of eligible) console.log(`eligible.currency.${row.currency}=${row.item_count};exact_total=${row.exact_total}`)

const privileges = await sql`
  select
    has_table_privilege('admin_actions','public.funding_batches','INSERT,UPDATE,DELETE') as admin_batch_dml,
    has_table_privilege('admin_actions','public.funding_batch_items','INSERT,UPDATE,DELETE') as admin_mapping_dml,
    has_table_privilege('admin_actions','public.cashback_items','UPDATE') as admin_cashback_update,
    has_table_privilege('admin_action_executor','public.funding_batches','INSERT') as executor_batch_insert,
    has_table_privilege('admin_action_executor','public.funding_batches','DELETE') as executor_batch_delete,
    has_column_privilege('admin_action_executor','public.funding_batches','status','UPDATE') as executor_batch_status_update,
    has_column_privilege('admin_action_executor','public.funding_batches','currency','UPDATE') as executor_batch_currency_update,
    has_table_privilege('admin_action_executor','public.funding_batch_items','INSERT') as executor_mapping_insert,
    has_table_privilege('admin_action_executor','public.funding_batch_items','DELETE') as executor_mapping_delete,
    has_column_privilege('admin_action_executor','public.funding_batch_items','id','UPDATE') as executor_mapping_lock_update,
    has_column_privilege('admin_action_executor','public.funding_batch_items','reservation_state','UPDATE') as executor_mapping_state_update,
    has_column_privilege('admin_action_executor','public.funding_batch_items','cashback_amount','UPDATE') as executor_mapping_amount_update,
    has_table_privilege('bot_replacement_actions','public.funding_batches','SELECT,INSERT,UPDATE,DELETE') as bot_funding_batch_access,
    has_table_privilege('bot_replacement_actions','public.funding_batch_items','SELECT,INSERT,UPDATE,DELETE') as bot_funding_mapping_access,
    has_table_privilege('admin_action_executor','public.cashback_items','DELETE') as executor_cashback_delete,
    has_table_privilege('admin_readonly','public.funding_batches','SELECT') as readonly_batch_select,
    has_table_privilege('admin_readonly','public.funding_batch_items','SELECT') as readonly_mapping_select,
    has_table_privilege('admin_readonly','public.funding_batch_items','INSERT,UPDATE,DELETE') as readonly_mapping_dml,
    has_table_privilege('admin_actions','public.funding_batches','INSERT,UPDATE,DELETE') as admin_funding_dml,
    has_table_privilege('admin_actions','public.cashback_items','UPDATE') as admin_cashback_update
`
for (const [name, value] of Object.entries(privileges[0])) console.log(`privilege.${name}=${value}`)

const constraints = await sql`
  select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as definition
  from pg_constraint
  where conrelid in ('public.funding_batches'::regclass,'public.funding_batch_items'::regclass,'public.cashback_items'::regclass)
    and contype in ('c','u','p')
  order by table_name, conname
`
for (const row of constraints) console.log(`constraint.${row.table_name}.${row.conname}=${row.definition}`)

const fundingIndexes = await sql`
  select indexname, indexdef from pg_indexes
  where schemaname='public' and tablename='funding_batch_items'
  order by indexname
`
for (const row of fundingIndexes) console.log(`index.${row.indexname}=${row.indexdef}`)

const functions = await sql`
  select p.oid::regprocedure::text as signature, r.rolname as owner, p.prosecdef as security_definer,
    array_to_string(p.proconfig, ',') as settings,
    has_function_privilege('admin_actions',p.oid,'EXECUTE') as admin_execute,
    has_function_privilege('admin_readonly',p.oid,'EXECUTE') as readonly_execute,
    has_function_privilege('bot_replacement_actions',p.oid,'EXECUTE') as bot_execute,
    coalesce((select bool_or(x.privilege_type='EXECUTE') from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee=0),false) as public_execute
  from pg_proc p join pg_roles r on r.oid=p.proowner join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='admin_actions_api' and p.proname in ('create_funding_draft','confirm_funding_received','cancel_funding_draft','guard_funding_batch_transition')
  order by signature
`
for (const row of functions) console.log(`function.${row.signature}=${row.owner};security_definer=${row.security_definer};settings=${row.settings};admin=${row.admin_execute};readonly=${row.readonly_execute};bot=${row.bot_execute};public=${row.public_execute}`)

const guards = await sql`
  select exists(select 1 from pg_trigger where tgrelid='public.funding_batches'::regclass and tgname='funding_batches_terminal_immutable' and not tgisinternal) as batch_guard,
    exists(select 1 from pg_indexes where schemaname='public' and indexname='cashback_items_funding_candidate_idx') as candidate_index
`
console.log(`guard.batch_immutable=${guards[0].batch_guard};index.funding_candidate=${guards[0].candidate_index}`)
