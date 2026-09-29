import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { neon } from '@neondatabase/serverless'

if (!process.env.DATABASE_URL) {
  try { loadEnvFile('.dev.vars') } catch { /* environment binding is preferred */ }
}
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL unavailable')
const sql = neon(databaseUrl)
const mode = process.argv[2] ?? 'pre'

const migration = readFileSync('drizzle/0037_safe_single_order_resync.sql', 'utf8')
const migrationHash = createHash('sha256').update(migration).digest('hex')
const [journal] = await sql`
  select count(*)::integer as count,
    coalesce(max(id), 0)::integer as max_id,
    count(*) filter (where hash = ${migrationHash})::integer as phase_count
  from drizzle.__drizzle_migrations
`

const [counts] = await sql`
  select
    (select count(*)::integer from public.affiliate_orders) as affiliate_orders,
    (select count(*)::integer from public.cashback_claims) as cashback_claims,
    (select count(*)::integer from public.cashback_items) as cashback_items,
    (select count(*)::integer from public.funding_batches) as funding_batches,
    (select count(*)::integer from public.funding_batch_items) as funding_batch_items,
    (select count(*)::integer from public.withdrawal_requests) as withdrawal_requests,
    (select count(*)::integer from public.withdrawal_request_items) as withdrawal_request_items,
    (select count(*)::integer from public.customer_notification_outbox) as notifications,
    (select count(*)::integer from order_reconciliation_api.order_reconciliation_events) as reconciliation_events
`

console.log(`mode=${mode}`)
console.log(`migration_count=${journal.count}`)
console.log(`migration_max_id=${journal.max_id}`)
console.log(`migration_0037_count=${journal.phase_count}`)
for (const [name, value] of Object.entries(counts)) console.log(`${name}=${value}`)

if (mode === 'post') {
  const [actionCounts] = await sql`
    select count(*)::integer as order_resync_attempts
    from admin_actions_api.order_resync_attempts
  `
  console.log(`order_resync_attempts=${actionCounts.order_resync_attempts}`)
  const [verification] = await sql`
    select
      to_regclass('admin_actions_api.order_resync_attempts') is not null as attempts_table,
      to_regclass('admin_actions_api.order_resync_action_safe') is not null as safe_view,
      to_regprocedure('admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)') is not null as prepare_function,
      to_regprocedure('admin_actions_api.complete_order_resync_failure(bigint,text,text,text,text)') is not null as failure_function,
      to_regprocedure('admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)') is not null as complete_function,
      has_function_privilege('admin_actions','admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)','EXECUTE') as admin_prepare_execute,
      has_function_privilege('admin_actions','admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)','EXECUTE') as admin_complete_execute,
      has_function_privilege('public','admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)','EXECUTE') as public_prepare_execute,
      has_function_privilege('public','admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)','EXECUTE') as public_complete_execute,
      has_function_privilege('admin_readonly','admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)','EXECUTE') as readonly_complete_execute,
      has_function_privilege('bot_replacement_actions','admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)','EXECUTE') as bot_complete_execute,
      has_table_privilege('admin_actions','public.affiliate_orders','INSERT,UPDATE,DELETE,TRUNCATE') as admin_order_dml,
      has_table_privilege('admin_actions','public.cashback_items','INSERT,UPDATE,DELETE,TRUNCATE') as admin_cashback_dml,
      has_table_privilege('admin_actions','public.cashback_claims','INSERT,UPDATE,DELETE,TRUNCATE') as admin_claim_dml,
      has_table_privilege('admin_actions','public.funding_batches','INSERT,UPDATE,DELETE,TRUNCATE') as admin_funding_dml,
      has_table_privilege('admin_actions','admin_actions_api.order_resync_attempts','INSERT,UPDATE,DELETE,TRUNCATE') as admin_attempt_dml,
      has_table_privilege('bot_replacement_actions','public.affiliate_orders','INSERT,UPDATE,DELETE,TRUNCATE') as bot_order_dml,
      has_table_privilege('bot_replacement_actions','public.cashback_items','INSERT,UPDATE,DELETE,TRUNCATE') as bot_cashback_dml,
      has_table_privilege('bot_replacement_actions','public.funding_batches','INSERT,UPDATE,DELETE,TRUNCATE') as bot_funding_dml,
      has_table_privilege('admin_readonly','admin_actions_api.order_resync_action_safe','SELECT') as readonly_safe_view
  `
  for (const [name, value] of Object.entries(verification)) console.log(`${name}=${value}`)

  const definitions = await sql`
    select p.proname,
      pg_get_userbyid(p.proowner) as owner,
      p.prosecdef as security_definer,
      p.proconfig::text as config,
      position('EXECUTE ' in upper(pg_get_functiondef(p.oid))) > 0 as dynamic_sql_marker
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'admin_actions_api'
      and p.proname in ('prepare_order_resync','complete_order_resync_failure','complete_order_resync')
    order by p.proname
  `
  for (const row of definitions) {
    console.log(`function=${row.proname};owner=${row.owner};security_definer=${row.security_definer};fixed_search_path=${String(row.config).includes('search_path=pg_catalog, admin_actions_api')};dynamic_sql_marker=${row.dynamic_sql_marker}`)
  }
}
