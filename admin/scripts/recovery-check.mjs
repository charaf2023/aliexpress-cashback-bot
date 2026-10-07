import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnvFile } from 'node:process'
import { fileURLToPath } from 'node:url'
import { neon } from '@neondatabase/serverless'

export const CRITICAL_RELATIONS = Object.freeze([
  ['users', 'public.users'],
  ['claims', 'public.cashback_claims'],
  ['affiliate_orders', 'public.affiliate_orders'],
  ['cashback_items', 'public.cashback_items'],
  ['funding_batches', 'public.funding_batches'],
  ['funding_items', 'public.funding_batch_items'],
  ['withdrawals', 'public.withdrawal_requests'],
  ['withdrawal_items', 'public.withdrawal_request_items'],
  ['allocations', 'public.withdrawal_payout_allocations'],
  ['payout_evidence', 'admin_actions_api.withdrawal_allocation_payouts'],
  ['allocation_failures', 'admin_actions_api.withdrawal_allocation_failure_events'],
  ['allocation_supersessions', 'admin_actions_api.withdrawal_allocation_supersessions'],
  ['replacement_requests', 'admin_actions_api.withdrawal_allocation_replacement_requests'],
  ['reconciliation_conflicts', 'order_reconciliation_api.order_financial_reconciliation_conflicts'],
  ['notifications', 'public.customer_notification_outbox'],
  ['notification_acknowledgements', 'admin_actions_api.notification_acknowledgements'],
  ['payment_methods', 'public.withdrawal_payment_methods'],
  ['setting_versions', 'admin_actions_api.business_setting_versions'],
  ['expense_categories', 'admin_actions_api.expense_categories'],
  ['expenses', 'admin_actions_api.business_expenses'],
  ['scheduled_job_runs', 'operations_api.scheduled_job_runs'],
  ['migration_journal', 'drizzle.__drizzle_migrations'],
])

const APP_ROLES = Object.freeze([
  'admin_readonly',
  'admin_actions',
  'admin_action_executor',
  'bot_replacement_actions',
])

const READ_ONLY_PREFIX = /^\s*(select|with|show)\b/i

export function assertReadOnlyQuery(statement) {
  if (!READ_ONLY_PREFIX.test(statement) || /\b(insert|update|delete|truncate|alter|drop|create|grant|revoke|call|copy)\b/i.test(statement)) {
    throw new Error('Recovery checks must be read-only.')
  }
  return statement
}

function safeSqlState(error) {
  const candidate = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return typeof candidate === 'string' && /^[0-9A-Z]{5}$/.test(candidate) ? candidate : undefined
}

function envFileCandidates() {
  const here = fileURLToPath(new URL('.', import.meta.url))
  return [resolve(process.cwd(), '.dev.vars'), resolve(here, '..', '..', '.dev.vars')]
}

export function resolveRecoveryMode(argv, env = process.env) {
  const production = argv.includes('--production')
  if (production) {
    if (!env.DATABASE_URL) {
      const envPath = envFileCandidates().find(existsSync)
      if (envPath) loadEnvFile(envPath)
    }
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required for an explicit production check.')
    return { mode: 'production', databaseUrl: env.DATABASE_URL }
  }

  if (!env.RECOVERY_DATABASE_URL) {
    throw new Error('RECOVERY_DATABASE_URL is required unless --production is explicitly supplied.')
  }
  return { mode: 'isolated_restore', databaseUrl: env.RECOVERY_DATABASE_URL }
}

async function query(client, statement, parameters = [], checkName = 'unspecified') {
  try {
    return await client.query(assertReadOnlyQuery(statement), parameters)
  } catch (error) {
    if (error && typeof error === 'object') error.recoveryCheckName = checkName
    throw error
  }
}

export async function runRecoveryCheck(client, mode) {
  const metadata = (await query(client, `
    select current_setting('server_version') as server_version,
      current_database() as database_name,
      current_user as database_role,
      pg_catalog.pg_database_size(current_database())::bigint as database_size_bytes,
      now() as checked_at
  `, [], 'metadata'))[0]

  const relationRows = await query(client, `
    select requested.label, requested.qualified_name,
      to_regclass(requested.qualified_name) is not null as present
    from (select * from unnest($1::text[], $2::text[]) as item(label, qualified_name)) requested
    order by requested.label
  `, [CRITICAL_RELATIONS.map(([label]) => label), CRITICAL_RELATIONS.map(([, name]) => name)], 'critical_relations')

  const missingRelations = relationRows.filter((row) => !row.present).map((row) => row.qualified_name)
  if (missingRelations.length > 0) {
    return {
      ok: false,
      mode,
      metadata,
      missing_relations: missingRelations,
      counts: {},
      invariants: {},
      privileges: {},
      security_definer: {},
    }
  }

  const counts = (await query(client, `
    select
      (select count(*)::int from public.users) as users,
      (select count(*)::int from public.cashback_claims) as claims,
      (select count(*)::int from public.affiliate_orders) as affiliate_orders,
      (select count(*)::int from public.cashback_items) as cashback_items,
      (select count(*)::int from public.funding_batches) as funding_batches,
      (select count(*)::int from public.funding_batch_items) as funding_items,
      (select count(*)::int from public.withdrawal_requests) as withdrawals,
      (select count(*)::int from public.withdrawal_request_items) as withdrawal_items,
      (select count(*)::int from public.withdrawal_payout_allocations) as allocations,
      (select count(*)::int from admin_actions_api.withdrawal_allocation_payouts) as payout_evidence,
      (select count(*)::int from admin_actions_api.withdrawal_allocation_failure_events) as allocation_failures,
      (select count(*)::int from admin_actions_api.withdrawal_allocation_supersessions) as allocation_supersessions,
      (select count(*)::int from admin_actions_api.withdrawal_allocation_replacement_requests) as replacement_requests,
      (select count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts) as reconciliation_conflicts,
      (select count(*)::int from public.customer_notification_outbox) as notifications,
      (select count(*)::int from admin_actions_api.notification_acknowledgements) as notification_acknowledgements,
      (select count(*)::int from public.withdrawal_payment_methods) as payment_methods,
      (select count(*)::int from admin_actions_api.business_setting_versions) as setting_versions,
      (select count(*)::int from admin_actions_api.expense_categories) as expense_categories,
      (select count(*)::int from admin_actions_api.business_expenses) as expenses,
      (select count(*)::int from operations_api.scheduled_job_runs) as scheduled_job_runs,
      (select count(*)::int from drizzle.__drizzle_migrations) as migration_count
  `, [], 'critical_counts'))[0]

  const invariants = (await query(client, `
    with effective_allocations as (
      select allocation.withdrawal_request_id, allocation.amount_usd
      from public.withdrawal_payout_allocations allocation
      where not exists (
        select 1 from admin_actions_api.withdrawal_allocation_supersessions supersession
        where supersession.original_allocation_id = allocation.id
      )
    ), allocation_totals as (
      select withdrawal_request_id, sum(amount_usd) as amount_usd
      from effective_allocations group by withdrawal_request_id
    ), setting_order as (
      select setting_code, effective_from, effective_to,
        lag(effective_to) over (partition by setting_code order by effective_from, id) as prior_end
      from admin_actions_api.business_setting_versions
    )
    select
      (select count(*)::int from public.cashback_claims claim left join public.users user_row on user_row.id=claim.user_id where user_row.id is null) as orphan_claim_users,
      (select count(*)::int from public.cashback_items item left join public.cashback_claims claim on claim.id=item.claim_id where claim.id is null) as orphan_cashback_claims,
      (select count(*)::int from public.cashback_items item left join public.affiliate_orders affiliate_order on affiliate_order.sub_order_id=item.sub_order_id where affiliate_order.sub_order_id is null) as orphan_cashback_orders,
      (select count(*)::int from public.funding_batch_items item left join public.funding_batches batch on batch.id=item.funding_batch_id where batch.id is null) as orphan_funding_batches,
      (select count(*)::int from public.funding_batch_items item left join public.cashback_items cashback on cashback.id=item.cashback_item_id where cashback.id is null) as orphan_funding_cashback,
      (select count(*)::int from public.withdrawal_requests withdrawal left join public.users user_row on user_row.id=withdrawal.user_id where user_row.id is null) as orphan_withdrawal_users,
      (select count(*)::int from public.withdrawal_request_items item left join public.withdrawal_requests withdrawal on withdrawal.id=item.withdrawal_request_id left join public.cashback_items cashback on cashback.id=item.cashback_item_id where withdrawal.id is null or cashback.id is null) as orphan_withdrawal_items,
      (select count(*)::int from public.withdrawal_payout_allocations allocation left join public.withdrawal_requests withdrawal on withdrawal.id=allocation.withdrawal_request_id left join public.withdrawal_payment_methods method on method.id=allocation.payment_method_id where withdrawal.id is null or method.id is null) as orphan_allocations,
      (select count(*)::int from admin_actions_api.withdrawal_allocation_payouts payout left join public.withdrawal_payout_allocations allocation on allocation.id=payout.allocation_id where allocation.id is null) as orphan_payout_evidence,
      (select count(*)::int from admin_actions_api.withdrawal_allocation_supersessions supersession left join public.withdrawal_payout_allocations original on original.id=supersession.original_allocation_id left join public.withdrawal_payout_allocations replacement on replacement.id=supersession.replacement_allocation_id where original.id is null or replacement.id is null or original.withdrawal_request_id<>replacement.withdrawal_request_id) as invalid_supersessions,
      (select count(*)::int from public.withdrawal_requests withdrawal join allocation_totals totals on totals.withdrawal_request_id=withdrawal.id where totals.amount_usd<>withdrawal.requested_amount_usd) as invalid_effective_allocation_totals,
      (select count(*)::int from public.withdrawal_requests where (status='paid' and paid_at is null) or (status<>'paid' and paid_at is not null) or (status='processing' and processing_at is null)) as impossible_withdrawal_states,
      (select count(*)::int from admin_actions_api.business_expenses expense where (status='active' and voided_at is not null) or (status in ('voided','superseded') and (voided_at is null or void_reason is null)) or (status='superseded' and not exists (select 1 from admin_actions_api.business_expenses replacement where replacement.supersedes_expense_id=expense.id))) as invalid_expense_history,
      (select count(*)::int from (select setting_code from admin_actions_api.business_setting_versions group by setting_code having count(*) filter (where effective_to is null)<>1) invalid_current) as invalid_current_settings,
      (select count(*)::int from setting_order where prior_end is not null and effective_from<prior_end) as overlapping_setting_versions,
      (select count(*)::int from admin_actions_api.admin_action_idempotency where status not in ('in_progress','completed','failed')) as invalid_admin_idempotency_states
  `, [], 'financial_invariants'))[0]

  const roleRows = await query(client, `
    select requested.role_name, role_row.rolcanlogin,
      role_row.rolsuper, role_row.rolcreaterole, role_row.rolcreatedb
    from unnest($1::text[]) requested(role_name)
    left join pg_catalog.pg_roles role_row on role_row.rolname=requested.role_name
    order by requested.role_name
  `, [APP_ROLES], 'application_roles')

  const privilegeSpecifications = [
    ['readonly_cashback_dml', 'admin_readonly', 'public.cashback_items', ['INSERT', 'UPDATE', 'DELETE']],
    ['readonly_withdrawal_dml', 'admin_readonly', 'public.withdrawal_requests', ['INSERT', 'UPDATE', 'DELETE']],
    ['actions_cashback_dml', 'admin_actions', 'public.cashback_items', ['INSERT', 'UPDATE', 'DELETE']],
    ['actions_withdrawal_dml', 'admin_actions', 'public.withdrawal_requests', ['INSERT', 'UPDATE', 'DELETE']],
    ['readonly_replacement_select', 'admin_readonly', 'admin_actions_api.withdrawal_allocation_replacement_requests', ['SELECT']],
    ['actions_expense_dml', 'admin_actions', 'admin_actions_api.business_expenses', ['INSERT', 'UPDATE', 'DELETE']],
    ['bot_replacement_direct_dml', 'bot_replacement_actions', 'admin_actions_api.withdrawal_allocation_replacement_requests', ['INSERT', 'UPDATE', 'DELETE']],
  ]
  const privileges = {}
  for (const [checkName, roleName, relationName, requestedPrivileges] of privilegeSpecifications) {
    let granted = false
    for (const requestedPrivilege of requestedPrivileges) {
      const [row] = await query(client,
        'select pg_catalog.has_table_privilege($1, $2, $3) as granted',
        [roleName, relationName, requestedPrivilege],
        `direct_privilege:${checkName}:${requestedPrivilege.toLowerCase()}`)
      granted ||= row.granted === true
    }
    privileges[checkName] = granted
  }

  const definerRows = await query(client, `
    select namespace.nspname as schema_name, procedure_row.proname as routine_name,
      pg_catalog.pg_get_function_identity_arguments(procedure_row.oid) as identity_arguments,
      owner.rolname as owner_name,
      procedure_row.proconfig,
      pg_catalog.has_function_privilege('public', procedure_row.oid, 'EXECUTE') as public_execute,
      procedure_row.prosrc ~* '\\mexecute\\M' as contains_dynamic_execute
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace on namespace.oid=procedure_row.pronamespace
    join pg_catalog.pg_roles owner on owner.oid=procedure_row.proowner
    where procedure_row.prosecdef
      and namespace.nspname in (
        'public','admin_actions_api','bot_actions_api','operations_api',
        'order_reconciliation_api','cashly_runtime_api','cashly_identity_api'
      )
    order by namespace.nspname, procedure_row.proname, identity_arguments
  `, [], 'security_definer_routines')

  const scheduledJobs = await query(client, `
    select distinct on (job_type) job_type, status, started_at, completed_at,
      duration_ms, error_category
    from operations_api.scheduled_job_runs
    order by job_type, completed_at desc
  `, [], 'scheduled_job_evidence')

  const definerDeviations = definerRows.filter((row) => {
    const config = Array.isArray(row.proconfig) ? row.proconfig : []
    return row.owner_name !== 'admin_action_executor'
      || row.public_execute
      || !config.some((entry) => /^search_path=/.test(entry))
      || row.contains_dynamic_execute
  }).map((row) => ({
    routine: `${row.schema_name}.${row.routine_name}(${row.identity_arguments})`,
    trusted_owner: row.owner_name === 'admin_action_executor',
    fixed_search_path: Array.isArray(row.proconfig) && row.proconfig.some((entry) => /^search_path=/.test(entry)),
    public_execute: row.public_execute,
    dynamic_execute: row.contains_dynamic_execute,
  }))

  const invariantFailures = Object.entries(invariants).filter(([, value]) => Number(value) !== 0)
  const privilegeFailures = Object.entries(privileges).filter(([, value]) => value === true)
  const executor = roleRows.find((row) => row.role_name === 'admin_action_executor')
  const roleFailures = roleRows.filter((row) => row.rolsuper || row.rolcreaterole || row.rolcreatedb)
  if (!executor || executor.rolcanlogin !== false) roleFailures.push({ role_name: 'admin_action_executor', rolcanlogin: executor?.rolcanlogin })

  return {
    ok: invariantFailures.length === 0 && privilegeFailures.length === 0 && roleFailures.length === 0 && definerDeviations.length === 0,
    mode,
    metadata,
    missing_relations: [],
    counts,
    invariants,
    privileges: {
      application_roles: roleRows,
      direct_privilege_checks: privileges,
    },
    security_definer: {
      routine_count: definerRows.length,
      deviations: definerDeviations,
    },
    scheduled_jobs: scheduledJobs,
  }
}

async function main() {
  try {
    const { mode, databaseUrl } = resolveRecoveryMode(process.argv.slice(2))
    const result = await runRecoveryCheck(neon(databaseUrl), mode)
    console.log(JSON.stringify(result, null, 2))
    if (!result.ok) process.exitCode = 2
  } catch (error) {
    const sqlstate = safeSqlState(error)
    const check = error && typeof error === 'object' && 'recoveryCheckName' in error
      && typeof error.recoveryCheckName === 'string' ? error.recoveryCheckName : undefined
    console.error(JSON.stringify({
      ok: false,
      error: 'recovery_check_failed',
      category: sqlstate === '42501' ? 'permission_denied' : 'database_unavailable_or_invalid',
      ...(check ? { check } : {}),
      ...(sqlstate ? { sqlstate } : {}),
    }))
    process.exitCode = 1
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
if (invokedPath === fileURLToPath(import.meta.url)) await main()
