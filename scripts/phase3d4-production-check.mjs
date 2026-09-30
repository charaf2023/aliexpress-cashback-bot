import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { neon } from '@neondatabase/serverless'

if (!process.env.DATABASE_URL) {
  try { loadEnvFile('.dev.vars') } catch { /* Production environment binding is preferred. */ }
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL unavailable')
const sql = neon(process.env.DATABASE_URL)
const mode = process.argv[2] ?? 'pre'
const [connectionIdentity] = await sql`select current_user as current_user, session_user as session_user`
console.log(`database_current_user=${connectionIdentity.current_user}`)
console.log(`database_session_user=${connectionIdentity.session_user}`)
const migration = readFileSync('drizzle/0038_financial_reconciliation_queue.sql', 'utf8')
const hash = createHash('sha256').update(migration).digest('hex')
const privilegeMigration = readFileSync('drizzle/0040_reapply_financial_reconciliation_grants.sql', 'utf8')
const privilegeHash = createHash('sha256').update(privilegeMigration).digest('hex')
const [journal] = await sql`
  select count(*)::integer as entry_count,
    coalesce(max(id),0)::integer as max_id,
    count(*) filter(where hash=${hash})::integer as migration_0038_count,
    count(*) filter(where hash=${privilegeHash})::integer as migration_0040_count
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
const [relationState] = await sql`
  select to_regclass('order_reconciliation_api.order_financial_reconciliation_conflicts') is not null as conflicts,
    to_regclass('order_reconciliation_api.order_financial_reconciliation_reviews') is not null as reviews
`
const extras = relationState.conflicts && relationState.reviews
  ? (await sql`select
      (select count(*)::integer from order_reconciliation_api.order_financial_reconciliation_conflicts) as financial_conflicts,
      (select count(*)::integer from order_reconciliation_api.order_financial_reconciliation_reviews) as financial_reviews`)[0]
  : { financial_conflicts: 0, financial_reviews: 0 }
console.log(`mode=${mode}`)
console.log(`migration_entry_count=${journal.entry_count}`)
console.log(`migration_max_id=${journal.max_id}`)
console.log(`migration_0038_hash_count=${journal.migration_0038_count}`)
console.log(`migration_0040_hash_count=${journal.migration_0040_count}`)
for (const [name, value] of Object.entries({ ...counts, ...extras })) console.log(`${name}=${value}`)
const ownerRoles = await sql`
  select rolname,rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
  from pg_roles where rolname in ('neondb_owner','admin_action_executor','order_reconciliation_data_owner') order by rolname
`
for (const role of ownerRoles) console.log(`role=${role.rolname};login=${role.rolcanlogin};inherit=${role.rolinherit};super=${role.rolsuper};createdb=${role.rolcreatedb};createrole=${role.rolcreaterole};replication=${role.rolreplication};bypassrls=${role.rolbypassrls}`)

if (mode === 'post') {
  const [verification] = await sql`
    select
      to_regclass('order_reconciliation_api.order_financial_reconciliation_conflicts') is not null as conflicts_table,
      to_regclass('order_reconciliation_api.order_financial_reconciliation_reviews') is not null as reviews_table,
      to_regclass('order_reconciliation_api.order_financial_reconciliation_conflicts_safe') is not null as safe_conflicts_view,
      to_regclass('order_reconciliation_api.order_financial_reconciliation_reviews_safe') is not null as safe_reviews_view,
      to_regprocedure('admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)') is not null as review_function,
      has_function_privilege('admin_actions','admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)','EXECUTE') as admin_execute,
      has_function_privilege('public','admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)','EXECUTE') as public_execute,
      has_function_privilege('admin_readonly','admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)','EXECUTE') as readonly_execute,
      has_function_privilege('bot_replacement_actions','admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)','EXECUTE') as bot_execute,
      has_table_privilege('admin_actions','order_reconciliation_api.order_financial_reconciliation_conflicts','INSERT,UPDATE,DELETE,TRUNCATE') as admin_conflict_dml,
      has_table_privilege('admin_readonly','order_reconciliation_api.order_financial_reconciliation_conflicts','INSERT,UPDATE,DELETE,TRUNCATE') as readonly_conflict_dml,
      has_table_privilege('admin_readonly','order_reconciliation_api.order_financial_reconciliation_conflicts_safe','SELECT') as readonly_conflict_read,
      has_table_privilege('admin_readonly','order_reconciliation_api.order_financial_reconciliation_reviews_safe','SELECT') as readonly_review_read,
      has_table_privilege('bot_replacement_actions','order_reconciliation_api.order_financial_reconciliation_conflicts','INSERT,UPDATE,DELETE,TRUNCATE') as bot_conflict_dml,
      has_table_privilege('admin_actions','order_reconciliation_api.order_financial_reconciliation_reviews','INSERT,UPDATE,DELETE,TRUNCATE') as admin_review_dml,
      has_table_privilege('bot_replacement_actions','order_reconciliation_api.order_financial_reconciliation_reviews','INSERT,UPDATE,DELETE,TRUNCATE') as bot_review_dml,
      has_sequence_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq','USAGE') as executor_conflict_sequence_usage,
      has_sequence_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq','SELECT') as executor_conflict_sequence_select,
      has_sequence_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews_id_seq','USAGE') as executor_review_sequence_usage,
      has_sequence_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews_id_seq','SELECT') as executor_review_sequence_select,
      has_schema_privilege('order_reconciliation_data_owner','order_reconciliation_api','USAGE') as data_owner_schema_usage,
      has_schema_privilege('order_reconciliation_data_owner','order_reconciliation_api','CREATE') as data_owner_schema_create,
      exists(select 1 from pg_auth_members m join pg_roles parent on parent.oid=m.roleid join pg_roles member on member.oid=m.member where parent.rolname='order_reconciliation_data_owner' and member.rolname='neondb_owner') as temporary_owner_membership_remains,
      (select grantor.rolname from pg_auth_members m join pg_roles parent on parent.oid=m.roleid join pg_roles member on member.oid=m.member join pg_roles grantor on grantor.oid=m.grantor where parent.rolname='order_reconciliation_data_owner' and member.rolname='neondb_owner') as temporary_owner_membership_grantor,
      exists(select 1 from pg_auth_members m join pg_roles parent on parent.oid=m.roleid join pg_roles member on member.oid=m.member where parent.rolname='order_reconciliation_data_owner' and member.rolname in ('admin_actions','admin_readonly','admin_action_executor','bot_replacement_actions')) as application_role_owner_membership,
      (select pg_get_userbyid(proowner) from pg_proc where oid='admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)'::regprocedure) as function_owner,
      (select prosecdef from pg_proc where oid='admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)'::regprocedure) as security_definer,
      (select proconfig::text from pg_proc where oid='admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)'::regprocedure) as function_config,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','SELECT,INSERT,UPDATE') as executor_conflict_rw,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','SELECT') as executor_conflict_select,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','INSERT') as executor_conflict_insert,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','UPDATE') as executor_conflict_update,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','DELETE,TRUNCATE') as executor_conflict_delete,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews','SELECT,INSERT') as executor_review_ri,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews','SELECT') as executor_review_select,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews','INSERT') as executor_review_insert,
      has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews','UPDATE,DELETE,TRUNCATE') as executor_review_mutation,
      (select relacl::text from pg_class where oid='order_reconciliation_api.order_financial_reconciliation_conflicts'::regclass) as conflict_acl,
      (select relacl::text from pg_class where oid='order_reconciliation_api.order_financial_reconciliation_reviews'::regclass) as reviews_acl,
      (select pg_get_userbyid(relowner) from pg_class where oid='order_reconciliation_api.order_financial_reconciliation_conflicts'::regclass) as conflict_table_owner,
      (select pg_get_userbyid(relowner) from pg_class where oid='order_reconciliation_api.order_financial_reconciliation_reviews'::regclass) as reviews_table_owner,
      (select not rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls from pg_roles where rolname='order_reconciliation_data_owner') as data_owner_role_safe
  `
  for (const [name,value] of Object.entries(verification)) console.log(`${name}=${value}`)
  const [triggers] = await sql`
    select count(*)::integer as trigger_count
    from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='order_reconciliation_api'
      and c.relname='order_reconciliation_events'
      and t.tgname='order_reconciliation_financial_conflicts'
      and not t.tgisinternal
  `
  console.log(`shared_reconciliation_trigger_count=${triggers.trigger_count}`)
}
