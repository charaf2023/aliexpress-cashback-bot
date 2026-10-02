import { loadEnvFile } from 'node:process'
import { neon } from '@neondatabase/serverless'

if (!process.env.DATABASE_URL) loadEnvFile('.dev.vars')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL unavailable')
const sql=neon(process.env.DATABASE_URL)

const [journal,counts,settings,expensePresence,indexes,claimsPlan,expensePrivileges]=await Promise.all([
  sql`select count(*)::int entries,coalesce(max(id),0)::int max_id from drizzle.__drizzle_migrations`,
  sql`select
    (select count(*)::int from users) users,
    (select count(*)::int from cashback_claims) claims,
    (select count(*)::int from affiliate_orders) affiliate_orders,
    (select count(*)::int from cashback_items) cashback_items,
    (select count(*)::int from funding_batches) funding_batches,
    (select count(*)::int from funding_batch_items) funding_items,
    (select count(*)::int from withdrawal_requests) withdrawals,
    (select count(*)::int from withdrawal_payout_allocations) allocations,
    (select count(*)::int from admin_actions_api.withdrawal_allocation_payouts) payout_evidence,
    (select count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts) reconciliation_conflicts,
    (select count(*)::int from customer_notification_outbox) notifications,
    (select count(*)::int from withdrawal_payment_methods) payment_methods`,
  sql`select setting_code,coalesce(numeric_value::text,integer_value::text) value from admin_actions_api.business_setting_current_safe order by setting_code`,
  sql`select to_regclass('admin_actions_api.business_expenses') is not null expenses_present,
    to_regclass('admin_actions_api.expense_categories') is not null categories_present`,
  sql`select exists(select 1 from pg_indexes where schemaname='public' and tablename='cashback_claims' and indexdef ~ '\(user_id\)') claims_user_id_index`,
  sql`explain (format json) select c.user_id,count(*)
    from cashback_claims c join affiliate_orders ao on ao.order_id=c.order_id
    where ao.first_seen_at>=now()-interval '30 days' and ao.first_seen_at<now()
      and ao.order_status<>'Invalid' group by c.user_id`,
  sql`select
    has_table_privilege('admin_actions','admin_actions_api.business_expenses','INSERT,UPDATE,DELETE') action_role_direct_dml,
    has_table_privilege('admin_readonly','admin_actions_api.business_expenses','INSERT,UPDATE,DELETE') read_role_direct_dml,
    has_function_privilege('public','admin_actions_api.void_business_expense(integer,text,text,text,text,text,text,boolean)','EXECUTE') public_void_execute,
    has_function_privilege('admin_actions','admin_actions_api.void_business_expense(integer,text,text,text,text,text,text,boolean)','EXECUTE') action_role_void_execute,
    (select rolcanlogin from pg_roles where rolname='admin_action_executor') executor_can_login`,
])

let expenseCounts={expenses:0,categories:0}
if(expensePresence[0]?.expenses_present&&expensePresence[0]?.categories_present){
  const [row]=await sql`select
    (select count(*)::int from admin_actions_api.business_expenses) expenses,
    (select count(*)::int from admin_actions_api.expense_categories) categories`
  expenseCounts=row
}

console.log(`migration_entries=${journal[0]?.entries};max_id=${journal[0]?.max_id}`)
console.log(`business_counts=${JSON.stringify(counts[0])}`)
console.log(`settings=${settings.map(row=>`${row.setting_code}:${row.value}`).join(',')}`)
console.log(`expense_tables_present=${expensePresence[0]?.expenses_present===true&&expensePresence[0]?.categories_present===true}`)
console.log(`expense_counts=${JSON.stringify(expenseCounts)}`)
console.log(`cashback_claims_user_id_index=${indexes[0]?.claims_user_id_index===true}`)
const planRoot=claimsPlan[0]?.['QUERY PLAN']?.[0]?.Plan
const planNodes=[]
const visit=node=>{if(!node)return;planNodes.push([node['Node Type'],node['Relation Name'],node['Index Name']].filter(Boolean).join(':'));for(const child of node.Plans??[])visit(child)}
visit(planRoot)
console.log(`cashback_claims_analytics_plan=${planNodes.join('>')}`)
console.log(`expense_privileges=${JSON.stringify(expensePrivileges[0])}`)
