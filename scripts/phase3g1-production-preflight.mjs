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

const [settingsSchema] = await sql`select to_regclass('admin_actions_api.business_setting_versions') is not null as installed`
if (settingsSchema.installed) {
  const versions = await sql`
    select setting_code,coalesce(numeric_value::text,integer_value::text) as value,
      version_id,effective_from::text
    from admin_actions_api.business_setting_current_safe order by setting_code
  `
  for (const row of versions) console.log(`setting.${row.setting_code}=${row.value};version=${row.version_id};effective=${row.effective_from}`)
  const checks = await sql`
    select
      (select count(*)::int from drizzle.__drizzle_migrations) as migration_entries,
      has_function_privilege('admin_actions','admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)','EXECUTE') as admin_min_exec,
      has_function_privilege('admin_actions','admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text)','EXECUTE') as admin_share_exec,
      has_function_privilege('bot_replacement_actions','admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)','EXECUTE') as bot_min_exec,
      has_function_privilege('bot_replacement_actions','admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text)','EXECUTE') as bot_share_exec,
      has_table_privilege('admin_actions','admin_actions_api.business_setting_versions','INSERT,UPDATE,DELETE') as admin_setting_dml,
      has_table_privilege('bot_replacement_actions','admin_actions_api.business_setting_versions','INSERT,UPDATE,DELETE') as bot_setting_dml,
      has_table_privilege('admin_readonly','admin_actions_api.business_setting_current_safe','SELECT') as readonly_current_select,
      has_table_privilege('admin_readonly','admin_actions_api.business_setting_versions','INSERT,UPDATE,DELETE') as readonly_setting_dml,
      has_column_privilege('admin_action_executor','admin_actions_api.business_setting_versions','effective_to','UPDATE') as executor_period_update,
      has_column_privilege('admin_action_executor','admin_actions_api.business_setting_versions','numeric_value','UPDATE') as executor_value_update,
      has_table_privilege('admin_action_executor','admin_actions_api.business_setting_versions','DELETE') as executor_setting_delete
  `
  for (const [name,value] of Object.entries(checks[0])) console.log(`setting_privilege.${name}=${value}`)
  const defs = await sql`
    select p.proname as function_name,pg_get_userbyid(p.proowner) as owner,p.prosecdef,
      coalesce(array_to_string(p.proconfig,','),'') as settings,
      has_function_privilege('public',p.oid,'EXECUTE') as public_execute
    from pg_proc p where p.oid in (
      'admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)'::regprocedure,
      'admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text)'::regprocedure,
      'order_reconciliation_api.reconcile_parent_order(text,timestamp with time zone,text,text,integer,text,jsonb)'::regprocedure
    ) order by p.proname
  `
  for (const row of defs) console.log(`function.${row.function_name}=owner:${row.owner};security_definer:${row.prosecdef};config:${row.settings};public_execute:${row.public_execute}`)
  const executor = await sql`
    select rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
    from pg_roles where rolname='admin_action_executor'
  `
  console.log(`executor_role=${JSON.stringify(executor[0] ?? null)}`)
  const executeMatrix = await sql`
    select
      has_function_privilege('admin_actions','admin_actions_api.record_business_setting_version(text,numeric,integer,integer,text,text,text,text,text,text)','EXECUTE') as admin_helper,
      has_function_privilege('admin_readonly','admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)','EXECUTE') as readonly_minimum,
      has_function_privilege('admin_readonly','admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text)','EXECUTE') as readonly_share,
      has_function_privilege('public','admin_actions_api.record_business_setting_version(text,numeric,integer,integer,text,text,text,text,text,text)','EXECUTE') as public_helper,
      has_function_privilege('public','admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text)','EXECUTE') as public_share
  `
  for (const [name,value] of Object.entries(executeMatrix[0])) console.log(`setting_privilege.${name}=${value}`)
  const constraints = await sql`
    select conname from pg_constraint where conrelid='admin_actions_api.business_setting_versions'::regclass
      and conname in ('business_setting_versions_typed_value_check','business_setting_versions_period_check') order by conname
  `
  console.log(`setting_constraints=${constraints.map(row => row.conname).join(',')}`)
}
