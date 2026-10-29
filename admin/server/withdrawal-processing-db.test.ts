import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve, sep } from 'node:path'
import { PgDialect } from 'drizzle-orm/pg-core'
import { drizzle as proxyDrizzle } from 'drizzle-orm/pg-proxy'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
const databaseOverride = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../src/db/client', () => ({ createDatabase: () => databaseOverride.current ?? ({
  select: () => ({ from: () => ({ where: () => ({ limit: async () => {
    const output = query("select id from public.withdrawal_requests where user_id=1 and status in ('requested','processing');").output
    return output ? [{ id: Number(output) }] : []
  } }) }) }),
  execute: async (statement: Parameters<PgDialect['sqlToQuery']>[0]) => {
    const compiled = new PgDialect().sqlToQuery(statement)
    const sql = compiled.sql.replace(/\$(\d+)/g, (_, number: string) => {
      const value = compiled.params[Number(number) - 1]
      if (value === null || value === undefined) return 'null'
      if (typeof value === 'boolean') return String(value)
      return "'" + String(value).replace(/'/g, "''") + "'"
    })
    const result = spawnSync(join(bin!, 'psql' + executable), [...psqlArgs().filter(value => value !== '-t'), '--csv'], { input: sql, encoding: 'utf8', windowsHide: true, timeout: 15000 })
    if (result.status !== 0) throw new Error('Local fixture query failed: ' + result.stderr)
    const lines = result.stdout.trim().split(/\r?\n/)
    const fields = lines.shift()?.split(',') ?? []
    return { rows: lines.filter(Boolean).map(line => {
      const values = line.match(/(?:"(?:[^"]|"")*"|[^,]*)(?:,|$)/g)?.filter(Boolean).map(value => value.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')) ?? []
      return Object.fromEntries(fields.map((field, index) => {
        const value = values[index] ?? ''
        return [field, value === '' ? null : ['id','withdrawal_request_id','item_count','owner_mismatch_count','other_active_mapping_count','reserved_count','available_count','claim_count','provider_order_count','cashback_count','withdrawal_count','notification_count','notification_failed_count','active_conflict_count','customer_item_count','cashback_item_count','allocation_count','total','draft_count','stale_draft_count','blocked_draft_count','confirmed_last_30_days'].includes(field) ? Number(value) : ['present','enabled','mapped_total_matches','amounts_valid','payout_exists','legacy_supported_method','legacy_destination_complete','amount_valid','method_snapshot_valid','destination_snapshot_valid','financially_locked','needs_review','awaiting_claims','pending_claims','pending_cashback_items','has_conflict','stale_lock','stale','blocked','has_open_conflict'].includes(field) ? value === 't' : value]
      }))
    }) }
  },
}) }))
import * as customerSchema from '../../src/db/schema'
import { findOrCreateTelegramUser, findTelegramUser, findBlockedTelegramUser } from '../../src/users/service'
import * as featureControls from '../../src/feature-controls/service'
import { createWithdrawalRequest } from '../../src/withdrawals/service'
import { inspectScheduledOrderWork } from '../../src/jobs/order-sync'
import { deliverCustomerNotifications } from '../../src/notifications/service'
import { getOrderDetail, getWithdrawalDetail, getUserDetail, getTelegramCustomerMetrics, listUsers, listCustomerSupportSection, listOrders, listWithdrawals, listFunding } from './read-service'
import { getOperationsOverview } from './operations-read-service'
import { getBusinessAnalytics, getCanonicalWithdrawalExecutiveSummary, getCanonicalWithdrawalFlowTrend, listExpenseCategories, listExpenses } from './analytics-read-service'
import { getCanonicalSettledEconomicsTrend, getCanonicalTreasuryPeriodEconomics, getTreasury } from './treasury-read-service'
import { getChannelFunnelExecutiveTrend, getChannelFunnelPaidCustomers } from './channel-funnel-read-service'
import { getExceptions } from './exceptions-read-service'

// No environment connection string is ever used. This suite creates a temporary
// loopback-only PostgreSQL cluster and applies the real forward migrations.
const executable = process.platform === 'win32' ? '.exe' : ''
const bin = (process.env.PATH ?? '').split(delimiter).find((path: string) =>
  ['initdb', 'pg_ctl', 'psql'].every(name => existsSync(join(path, name + executable))))
if (!bin) throw new Error('The required PostgreSQL integration suite needs initdb, pg_ctl, and psql on PATH.')
const suite = describe
let directory = ''
let port = 0
let clusterMarker = ''
let started = false
let operationsUpgradeAppliedFromPreviousVersion = false
let localeUpgradeAppliedFromPreviousVersion = false
let supportActivityUpgradeAppliedFromPreviousVersion = false
let identityUpgradeAppliedFromPreviousVersion = false
let destinationCountryUpgradeAppliedFromPreviousVersion = false
let runtimeRoleBootstrapRequired = false
let runtimeRoleUpgradeApplied = false
let crossProviderIdentityUpgradeApplied = false
let identityDefinerOwnershipRepairApplied = false
let reconciliationCenterUpgradeApplied = false
let reconciliationCenterRollbackVerified = false
let lifecycleNotificationsUpgradeApplied = false
let lifecycleNotificationsRollbackVerified = false
let notificationReadStateRollbackVerified = false
let acquisitionFoundationRollbackVerified = false
const psqlArgs = () => ['-X', '-q', '-t', '-A', '-h', '127.0.0.1', '-p', String(port), '-U', 'test_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
function command(name: string, args: string[]) {
  // pg_ctl's child server can inherit a synchronous child's pipe handles on
  // Windows. Ignoring stdio avoids spawnSync waiting for the long-lived server.
  const ignoreOutput = name === 'pg_ctl'
  const result = spawnSync(join(bin!, name + executable), args, {
    ...(ignoreOutput ? { stdio: 'ignore' as const } : { encoding: 'utf8' as const }),
    windowsHide: true,
    timeout: name === 'pg_ctl' ? 60000 : name === 'initdb' ? 60000 : 30000,
  })
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (typeof result.stderr === 'string' ? result.stderr.trim() : '')
    throw new Error(`Local PostgreSQL ${name} failed${result.signal ? ` (${result.signal})` : ''}${detail ? `: ${detail}` : '.'}`)
  }
  return typeof result.stdout === 'string' ? result.stdout.trim() : ''
}
function query(sql: string, failureAllowed = false) {
  const result = spawnSync(join(bin!, 'psql' + executable), psqlArgs(), { input: sql, encoding: 'utf8', windowsHide: true, timeout: 15000 })
  if (!failureAllowed && result.status !== 0) throw new Error('Local fixture query failed: ' + result.stderr)
  return { status: result.status, output: result.stdout.trim(), error: result.stderr }
}
function runtimeProxyDatabase() {
  const database = proxyDrizzle(async (statement, params) => {
    const rendered = statement.replace(/\$(\d+)/g, (_, index: string) => {
      const value = params[Number(index) - 1]
      if (value === null || value === undefined) return 'null'
      if (typeof value === 'boolean') return String(value)
      return "'" + String(value).replace(/'/g, "''") + "'"
    })
    const result = spawnSync(join(bin!, 'psql' + executable),
      [...psqlArgs().filter(value => value !== '-t'), '--csv'],
      { input: `set role cashly_runtime; ${rendered}`, encoding: 'utf8', windowsHide: true, timeout: 15000 })
    if (result.status !== 0) throw new Error('Disposable runtime query failed: ' + result.stderr)
    const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean)
    const columns = lines.shift()?.split(',') ?? []
    return { rows: lines.map(line => {
      const values = line.match(/(?:"(?:[^"]|"")*"|[^,]*)(?:,|$)/g)?.filter(Boolean)
        .map(value => value.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')) ?? []
      return values.map((value, index) => value === '' ? null
        : /^(?:id|user_id|users_id|customer_identities_id)$/.test(columns[index] ?? '') ? Number(value)
          : value === 't' ? true : value === 'f' ? false : value)
    }) }
  }, { schema: customerSchema })
  // The production Neon adapter returns { rows }; pg-proxy returns rows.
  const execute = database.execute.bind(database)
  Object.defineProperty(database, 'execute', { value: async (statement: Parameters<typeof execute>[0]) =>
    ({ rows: await execute(statement) }) })
  return database
}
async function availableLoopbackPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Unable to allocate a disposable PostgreSQL port.')
  const selected = address.port
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  return selected
}
async function waitForPostgresReady(timeoutMs = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ready = query("select current_setting('cluster_name');", true)
    if (ready.status === 0 && ready.output === clusterMarker) return true
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return false
}
function postgresServerRunning(): boolean {
  const result = spawnSync(join(bin!, 'pg_ctl' + executable), ['status', '-D', directory], { stdio: 'ignore', windowsHide: true, timeout: 5000 })
  return result.status === 0
}
function stopDisposablePostgres(timeoutSeconds: number): void {
  if (!postgresServerRunning()) return
  try { command('pg_ctl', ['-D', directory, '-m', 'fast', '-w', '-t', String(timeoutSeconds), 'stop']) }
  catch (error) {
    // Windows may finish shutdown between the status probe and pg_ctl stop.
    // Accept that race only when this exact disposable data directory is now stopped.
    if (postgresServerRunning()) throw error
  }
}
async function cleanupTempCluster(): Promise<void> {
  if (!directory || !existsSync(directory)) return
  const target = realpathSync(directory), root = realpathSync(tmpdir())
  if (!target.startsWith(root + sep) || !/^cashback-withdrawal-test-[A-Za-z0-9]+$/.test(target.split(sep).at(-1) ?? '')) {
    throw new Error('Unsafe temporary PostgreSQL cleanup target.')
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    try { rmSync(target, { recursive: true }); return }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(code ?? '') || attempt === 7) throw error
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
    }
  }
}
function concurrentQuery(sql: string) {
  return new Promise<string>((done, reject) => {
    const process = spawn(join(bin!, 'psql' + executable), psqlArgs(), { windowsHide: true })
    let output = '', error = ''
    let settled = false
    const timeout = setTimeout(() => {
      process.kill()
      if (!settled) { settled = true; reject(new Error('Local concurrent PostgreSQL query exceeded its 15-second deadline.')) }
    }, 15000)
    process.stdout.on('data', chunk => output += chunk)
    process.stderr.on('data', chunk => error += chunk)
    process.on('error', cause => {
      clearTimeout(timeout)
      if (!settled) { settled = true; reject(cause) }
    })
    process.on('close', code => {
      clearTimeout(timeout)
      if (settled) return
      settled = true
      code === 0 ? done(output.trim()) : reject(new Error(error || `Local concurrent PostgreSQL query exited with status ${code}.`))
    })
    process.stdin.end(sql)
  })
}
const call = (key = 'request-key-00000001', actor = 'test-actor') => `set role admin_actions; select result_code from admin_actions_api.start_withdrawal_processing(1, '${actor}', 'operator@example.invalid', 'operations', 'test-correlation', '${key}', 'Begin synthetic processing');`
const rejectCall = (key = 'reject-key-000000001', actor = 'finance-actor') => `set role admin_actions; select result_code from admin_actions_api.reject_withdrawal(1, '${actor}', 'finance@example.invalid', 'finance', 'reject-correlation', '${key}', 'Customer request reviewed and rejected');`
const revealCall = (allocationId = 1) => `set role admin_actions; select result_code from admin_actions_api.reveal_withdrawal_allocation_destination(1,${allocationId},'access-subject-123','finance@example.invalid','finance','reveal-correlation','Preparing synthetic external payout');`
const paidReference = 'a'.repeat(64)
const markUsdtPaidCall = (
  key = 'usdt-paid-key-0000001', actor = 'finance-actor',
  allocated = '5.1250003', actual = allocated, reference = paidReference,
) => `set role admin_actions; select result_code from admin_actions_api.mark_usdt_allocation_paid(1,1,'${actor}','finance@example.invalid','finance','usdt-paid-correlation','${key}','External transfer confirmed','${allocated}','${actual}','${reference}');`
const markMobilePaidCall = (
  key = 'mobile-paid-key-000001', actor = 'finance-actor',
  allocated = '5.1250003', rate = '270', actual = '1383.75',
  reference: string | null = 'SAFE-MOBILE-REFERENCE-001',
) => `set role admin_actions; select result_code from admin_actions_api.mark_mobile_allocation_paid(1,1,'${actor}','finance@example.invalid','finance','mobile-paid-correlation','${key}','External mobile top-up confirmed','${allocated}','${rate}','Synthetic operator quote','2026-09-23T10:00:00Z'::timestamptz,'${actual}',${reference === null ? 'null' : `'${reference}'`},true);`
const markFailedCall = (
  key = 'failed-key-000000001', actor = 'finance-actor',
  category = 'provider_rejected', confirmed = true,
) => `set role admin_actions; select result_code from admin_actions_api.mark_allocation_failed(1,1,'${actor}','finance@example.invalid','finance','failed-correlation','${key}','Provider confirmed that no value was delivered','${category}',${confirmed});`
const manualPresentation = JSON.stringify({
  version: 2,
  name: { ar: 'تحويل يدوي', en: 'Manual payout', fr: 'Paiement manuel' },
  instructions: { ar: 'أدخل معلومات الدفع', en: 'Enter payout details', fr: 'Saisissez les coordonnées' },
  fields: [
    { key: 'accountName', order: 10, required: true, type: 'text', validation: 'plain_text',
      label: { ar: 'الاسم', en: 'Name', fr: 'Nom' }, help: { ar: 'الاسم الكامل', en: 'Full name', fr: 'Nom complet' } },
    { key: 'accountNumber', order: 20, required: true, type: 'number', validation: 'numeric',
      label: { ar: 'الرقم', en: 'Number', fr: 'Numéro' }, help: { ar: 'رقم الحساب', en: 'Account number', fr: 'Numéro de compte' } },
  ],
}).replace(/'/g, "''")
function makeManualProcessingFixture(currency: 'USD' | 'DZD') {
  makeSplitProcessingFixture()
  expect(query(`select public.valid_manual_payout_destination('${manualPresentation}'::jsonb,'{"accountName":"Synthetic Name","accountNumber":"001234"}'::jsonb)::text;`).output).toBe('true')
  query(`insert into public.withdrawal_payment_methods
    (code,display_name,enabled,payout_currency,display_order,minimum_allocation_usd,
      destination_type,customer_instructions,customer_presentation)
    values('manual_fixture','Manual payout',true,'${currency}',30,0.01,
      'manual_payout','Enter payout details','${manualPresentation}'::jsonb)
    on conflict(code) do update set payout_currency=excluded.payout_currency,
      enabled=true,customer_presentation=excluded.customer_presentation;
    update public.withdrawal_payout_allocations set
      payment_method_id=(select id from public.withdrawal_payment_methods where code='manual_fixture'),
      method_code_snapshot='manual_fixture',method_display_name_snapshot='Manual payout',
      payout_currency_snapshot='${currency}',destination_type_snapshot='manual_payout',
      destination_schema_snapshot='${manualPresentation}'::jsonb,
      destination_schema_revision_snapshot=(select customer_presentation_revision from public.withdrawal_payment_methods where code='manual_fixture'),
      destination_data='{"accountName":"Synthetic Name","accountNumber":"001234"}'::jsonb
      where id=1;`)
}
const markManualPaidCall = (currency: 'USD' | 'DZD', key = 'manual-paid-key-000001',
  actual = currency === 'DZD' ? '1383.75' : '5.1250003') =>
  `set role admin_actions; select result_code from admin_actions_api.mark_manual_allocation_paid(
    1,1,'finance-actor','finance@example.invalid','finance','manual-paid-request',
    '${key}','External manual transfer confirmed','5.1250003','${actual}','${currency}',
    ${currency === 'DZD' ? "'270','Synthetic operator quote',clock_timestamp()" : 'null,null,null'},
    'SAFE-MANUAL-REFERENCE-${currency}',true);`
function makeSplitProcessingFixture(type: 'usdt_wallet' | 'mobile_topup' = 'usdt_wallet') {
  const destination = type === 'usdt_wallet'
    ? `'{"walletAddress":"SYNTHETIC-NOT-A-WALLET","walletNetwork":"TRC20"}'::jsonb`
    : `'{"phoneNumber":"0000000000","mobileOperator":"Synthetic Operator"}'::jsonb`
  const display = type === 'usdt_wallet' ? 'USDT' : 'Mobile Top-up'
  const currency = type === 'usdt_wallet' ? 'USDT' : 'DZD'
  query(`begin;
    update public.withdrawal_requests set status='processing', allocation_model='split',
      payout_method='allocations', processing_at=now(), updated_at=now() where id=1;
    insert into public.withdrawal_payout_allocations(
      id, withdrawal_request_id, payment_method_id, method_code_snapshot,
      method_display_name_snapshot, payout_currency_snapshot,
      destination_type_snapshot, destination_data, amount_usd, state, processing_at
    ) values (
      1, 1, (select id from public.withdrawal_payment_methods where code='${type}'),
      '${type}', '${display}', '${currency}', '${type}', ${destination},
      5.1250003, 'processing', now()
    ); commit;`)
}
function makeEligibleWebReplacementFixture() {
  query("update public.withdrawal_payment_methods set enabled=true where code='usdt_wallet';")
  makeSplitProcessingFixture()
  query("select setval(pg_get_serial_sequence('public.withdrawal_payout_allocations','id'),(select max(id) from public.withdrawal_payout_allocations),true);")
  expect(query(markFailedCall('replacement-failure-key-0001')).output).toBe('failed_recorded')
  query(`insert into admin_actions_api.withdrawal_allocation_replacement_requests(
    withdrawal_id,original_allocation_id,customer_id,exact_amount_usd,status,requested_by_actor_type,
    requested_by_actor_reference,finance_reason,expires_at,request_reference
  ) values(1,1,1,5.1250003,'pending_customer','cloudflare_access','fixture-finance',
    'Eligible isolated replacement fixture',now()+interval '1 hour','web-replacement-request-0001');`)
  return query("select web_reference::text from admin_actions_api.withdrawal_allocation_replacement_requests where request_reference='web-replacement-request-0001';").output
}
const fixture = `
truncate public.users cascade;
delete from public.affiliate_orders;
truncate order_reconciliation_api.order_financial_reconciliation_reviews,
  order_reconciliation_api.order_financial_reconciliation_conflicts,
  admin_actions_api.order_resync_attempts, admin_actions_api.business_expenses,
  admin_actions_api.admin_action_audit,
  admin_actions_api.admin_action_idempotency;
insert into public.users(id,telegram_user_id) values(1,'SYNTHETIC-USER-1'),(2,'SYNTHETIC-USER-2');
insert into public.cashback_claims(id,order_id,user_id) values(1,'SYNTHETIC-ORDER-1',1);
insert into public.affiliate_orders(sub_order_id,order_id,order_status) values('SYNTHETIC-ITEM-1','SYNTHETIC-ORDER-1','Completed'),('SYNTHETIC-ITEM-2','SYNTHETIC-ORDER-1','Completed');
insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,cashback_amount) values
(1,1,'SYNTHETIC-ITEM-1','reserved_for_withdrawal',3000,'USD',3.1250001),
(2,1,'SYNTHETIC-ITEM-2','reserved_for_withdrawal',3000,'USD',2.0000002);
insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method,wallet_address,wallet_network)
values(1,1,'requested',5.1250003,'usdt_wallet','SYNTHETIC-NOT-A-WALLET','SYNTHETIC');
insert into public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd) values(1,1,3.1250001),(1,2,2.0000002);
`
const manualOrderId = '987654321098'
function manualPayload(status: string, observedAt: string, commission: string | null = '10') {
  return JSON.stringify([{
    subOrderId:'123456789012', orderId:manualOrderId, trackingId:'bot', orderPlatform:null,
    shipToCountry:'DZ', orderStatus:status, productId:null, productTitle:null,
    productCount:null, settledCurrency:'USD', paidAmount:'100', commissionRate:null,
    estimatedPaidCommission:'10', estimatedFinishedCommission:commission,
    finishedAmount:null, paidTime:null, finishedTime:null,
    completedSettlementTime:null, createdTime:null, observedAt,
  }]).replace(/'/g,"''")
}
function resetManualOrderFixture(itemState = 'pending') {
  query(`truncate public.users cascade;
    delete from public.affiliate_orders;
    truncate public.funding_batches cascade;
    truncate order_reconciliation_api.order_reconciliation_events;
    truncate order_reconciliation_api.order_financial_reconciliation_reviews,
      order_reconciliation_api.order_financial_reconciliation_conflicts,
      admin_actions_api.order_resync_attempts,
      admin_actions_api.admin_action_audit,
      admin_actions_api.admin_action_idempotency restart identity;
    insert into public.users(id,telegram_user_id) values(1,'SYNTHETIC-USER-1');
    insert into public.cashback_claims(id,order_id,user_id,status)
      values(1,'${manualOrderId}',1,'pending');
    insert into public.affiliate_orders(sub_order_id,order_id,tracking_id,ship_to_country,order_status,
      settled_currency,paid_amount,estimated_paid_commission,estimated_finished_commission,last_synced_at)
      values('123456789012','${manualOrderId}','bot','DZ','Payment Completed','USD',100,10,10,'2026-09-20T09:00:00Z');
    insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,
      source_currency,source_commission,cashback_amount)
      values(1,1,'123456789012','${itemState}',3000,
        ${itemState === 'pending' ? 'null,null,null' : "'USD',10,3"});`)
}
function prepareManualResync(key = 'manual-resync-key-0001', actor = 'finance-actor') {
  const output = query(`set role admin_actions;
    select result_code || '|' || attempt_id::text
    from admin_actions_api.prepare_order_resync('${manualOrderId}','${actor}',
      'finance@example.invalid','finance','manual-request','${key}',
      'Customer reported stale order status',true);`).output
  const [resultCode, id] = output.split('|')
  return { resultCode, attemptId:Number(id) }
}
function completeManualResync(attemptId: number, status: string, observedAt: string,
  actor = 'finance-actor', requestId = 'manual-request', commission: string | null = '10') {
  const hash = 'a'.repeat(64)
  return `set role admin_actions;
    select result_code from admin_actions_api.complete_order_resync(
      ${attemptId},'${actor}','${requestId}','${observedAt}'::timestamptz,
      'bot','DZ',3000,'${hash}','${manualPayload(status,observedAt,commission)}'::jsonb);`
}
suite('isolated PostgreSQL withdrawal processing', () => {
  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'cashback-withdrawal-test-'))
    clusterMarker = `cashly-test-${randomUUID()}`
    command('initdb', ['-D', directory, '-U', 'test_owner', '-A', 'trust', '--no-locale', '-E', 'UTF8'])
    const logPath = join(directory, 'test-server.log')
    let ready = false
    for (let attempt = 0; attempt < 4 && !ready; attempt++) {
      port = await availableLoopbackPort()
      const logStart = existsSync(logPath) ? readFileSync(logPath, 'utf8').length : 0
      started = true // teardown also checks whether startup partially succeeded
      command('pg_ctl', ['-D', directory, '-l', logPath, '-o', `-h 127.0.0.1 -p ${port} -F -c cluster_name=${clusterMarker}`, 'start'])
      ready = await waitForPostgresReady()
      if (ready) break
      const fullLog = existsSync(logPath) ? readFileSync(logPath, 'utf8') : ''
      const attemptLog = fullLog.slice(logStart)
      const portCollision = /could not bind|address already in use|could not create any TCP\/IP sockets/i.test(attemptLog)
      if (!portCollision) {
        const detail = attemptLog.split(/\r?\n/).slice(-20).join('\n') || '(no PostgreSQL startup log was produced)'
        throw new Error(`Disposable PostgreSQL did not become ready on its verified loopback cluster within 20 seconds.\n${detail}`)
      }
      stopDisposablePostgres(10)
      const stopDeadline = Date.now() + 3000
      while (postgresServerRunning() && Date.now() < stopDeadline) await new Promise(resolve => setTimeout(resolve, 100))
      if (postgresServerRunning()) throw new Error('PostgreSQL port-collision retry could not stop its disposable server safely.')
      started = false
    }
    if (!ready) throw new Error('Could not allocate a free PostgreSQL loopback port after four bounded attempts.')
    query('create role neondb_owner nologin; create role admin_readonly nologin;')
    const journal = JSON.parse(readFileSync(resolve('drizzle/meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }
    for (const entry of journal.entries) {
      if(entry.tag==='0046_safe_operations_replacement_count'){
        const absent=query("select (to_regprocedure('operations_api.active_replacement_request_count()') is null)::text;").output
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        const present=query("select (to_regprocedure('operations_api.active_replacement_request_count()') is not null)::text;").output
        operationsUpgradeAppliedFromPreviousVersion=absent==='true'&&present==='true'
      }else if(entry.tag==='0047_cashly_customer_locale'){
        query("insert into public.users(telegram_user_id) values('SYNTHETIC-PRE-LOCALE-USER');")
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        localeUpgradeAppliedFromPreviousVersion = query("select locale from public.users where telegram_user_id='SYNTHETIC-PRE-LOCALE-USER';").output === 'ar'
      }else if(entry.tag==='0048_cashly_support_activity'){
        const absent=query("select (to_regclass('public.support_tickets') is null and to_regclass('public.public_activity_outbox') is null)::text;").output
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        const present=query("select (to_regclass('public.support_tickets') is not null and to_regclass('public.public_activity_outbox') is not null)::text;").output
        supportActivityUpgradeAppliedFromPreviousVersion=absent==='true'&&present==='true'
      }else if(entry.tag==='0049_cashly_customer_identity'){
        const absent=query("select (to_regclass('public.customer_identities') is null and to_regclass('public.customer_web_sessions') is null)::text;").output
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        const present=query("select (to_regclass('public.customer_identities') is not null and to_regclass('public.customer_web_sessions') is not null)::text;").output
        const backfilled=query("select count(*) from public.customer_identities ci join public.users u on u.id=ci.user_id where ci.provider='telegram' and ci.provider_user_id=u.telegram_user_id;").output
        identityUpgradeAppliedFromPreviousVersion=absent==='true'&&present==='true'&&Number(backfilled)>=1
      }else if(entry.tag==='0052_customer_destination_country'){
        const existingUsers=query('select count(*) from public.users;').output
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        const backfilled=query("select count(*) from public.users where destination_country_code='DZ' and destination_country_confirmed_at is not null;").output
        destinationCountryUpgradeAppliedFromPreviousVersion=Number(existingUsers)>0&&backfilled===existingUsers
      }else if(entry.tag==='0053_cashly_runtime_least_privilege'){
        const migration=readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8')
        runtimeRoleBootstrapRequired=query(migration,true).status!==0
          && query("select (to_regnamespace('cashly_runtime_api') is null)::text;").output==='true'
        query('create role cashly_runtime login nosuperuser nocreatedb nocreaterole noreplication nobypassrls;')
        query(migration)
        runtimeRoleUpgradeApplied=query("select (to_regprocedure('cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)') is not null)::text;").output==='true'
      }else if(entry.tag==='0054_google_cross_provider_identity'){
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        crossProviderIdentityUpgradeApplied=query("select (to_regprocedure('cashly_identity_api.create_pending_customer(text,text)') is not null)::text;").output==='true'
      }else if(entry.tag==='0055_identity_security_definer_ownership'){
        const before=query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_roles owner_role on owner_role.oid=p.proowner where n.nspname='cashly_identity_api' and owner_role.rolcanlogin;").output
        query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
        const after=query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='cashly_identity_api' and pg_get_userbyid(p.proowner)='admin_action_executor';").output
        identityDefinerOwnershipRepairApplied=before==='7'&&after==='7'
      }else if(entry.tag==='0061_financial_reconciliation_center'){
        query(`insert into public.users(id,telegram_user_id) values(910061,'SYNTHETIC-PHASE17-UPGRADE');
          insert into public.cashback_claims(id,order_id,user_id,status) values(910061,'SYNTHETIC-PHASE17-ORDER',910061,'pending');
          insert into public.affiliate_orders(sub_order_id,order_id,order_status,settled_currency,estimated_finished_commission)
            values('SYNTHETIC-PHASE17-SUB','SYNTHETIC-PHASE17-ORDER','Completed Settlement','USD',10);
          insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,source_commission,cashback_amount)
            values(910061,910061,'SYNTHETIC-PHASE17-SUB','available',3000,'USD',10,3);
          insert into order_reconciliation_api.order_financial_reconciliation_conflicts(
            claim_id,parent_order_id,sub_order_id,cashback_item_id,customer_id,conflict_type,provider_status,cashback_state,
            committed_cashback_amount,committed_currency,committed_source_commission,provider_source_commission,
            provider_cashback_equivalent,provider_currency,first_detection_source,last_detection_source,review_status,
            first_detected_at,last_observed_at)
          values(910061,'SYNTHETIC-PHASE17-ORDER','SYNTHETIC-PHASE17-SUB',910061,910061,
            'provider_invalid_after_funding','Invalid','available',3,'USD',10,0,0,'USD','scheduled','manual_future','open',
            now()-interval '2 hours',now()-interval '1 hour');
          select result_code from admin_actions_api.review_order_financial_reconciliation_conflict(
            1,'resolve_external','synthetic-phase17-actor','synthetic@example.invalid','finance','synthetic-phase17-request',
            'synthetic-phase17-key-0001','Synthetic migration backfill verification');`)
        const migration=readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8')
        const forced=query(`begin; ${migration}\nselect 1/0; commit;`,true)
        reconciliationCenterRollbackVerified=forced.status!==0
          && query("select (to_regclass('order_reconciliation_api.financial_reconciliation_current_findings') is null)::text;").output==='true'
          && query("select count(*) from information_schema.columns where table_schema='order_reconciliation_api' and table_name='order_financial_reconciliation_conflicts' and column_name='finding_code';").output==='0'
          && query("select count(*) from order_reconciliation_api.order_financial_reconciliation_conflicts;").output==='1'
        query(migration)
        reconciliationCenterUpgradeApplied=
          query("select finding_code||'|'||category||'|'||status||'|'||resolution_kind from order_reconciliation_api.order_financial_reconciliation_conflicts where cashback_item_id=910061;").output
            ==='provider_invalid_after_funding|provider_order|resolved|external_verified'
          && query("select review_action||'|'||resulting_status||'|'||resolution_kind from order_reconciliation_api.order_financial_reconciliation_reviews where finding_id=1;").output
            ==='external_verified|resolved|external_verified'
          && query("select cashback_amount::text||'|'||source_commission::text||'|'||state from public.cashback_items where id=910061;").output
            ==='3|10|available'
          && query("select (to_regclass('order_reconciliation_api.financial_reconciliation_current_findings') is not null)::text;").output==='true'
      }else if(entry.tag==='0062_lifecycle_notifications'){
        const migration=readFileSync(resolve('drizzle', entry.tag + '.sql'),'utf8')
        // Earlier migrations run as the disposable cluster bootstrap owner. Model the
        // production migration authority explicitly for the objects 0062 must alter.
        query(`alter schema public owner to neondb_owner;
          alter table public.customer_notification_outbox owner to neondb_owner;
          alter table public.cashback_claims owner to neondb_owner;
          alter table public.cashback_items owner to neondb_owner;
          alter table public.withdrawal_requests owner to neondb_owner;
          alter table public.support_ticket_messages owner to neondb_owner;
          alter table public.support_tickets owner to neondb_owner;`)
        const forced=query(`begin; set role neondb_owner; ${migration}\nselect 1/0; commit;`,true)
        lifecycleNotificationsRollbackVerified=forced.status!==0
          && query("select count(*) from pg_constraint where conname='customer_notification_outbox_status_valid';").output==='0'
          && query("select count(*) from pg_trigger where tgname='cashback_item_lifecycle_notifications';").output==='0'
        query(`set role neondb_owner; ${migration}\nreset role;`)
        lifecycleNotificationsUpgradeApplied=
          query("select count(*) from pg_trigger where tgname in ('cashback_claim_expiry_notification','cashback_item_lifecycle_notifications','withdrawal_lifecycle_notification','allocation_replacement_required_notification','support_reply_lifecycle_notification','support_resolved_lifecycle_notification');").output==='6'
          && Number(query("select count(*) from pg_proc p where p.prosecdef and p.proconfig @> array['search_path=pg_catalog, public'] and p.proname like 'enqueue_%_notification';").output)>=4
      }else if(entry.tag==='0063_notification_read_state'){
        const migration=readFileSync(resolve('drizzle',entry.tag+'.sql'),'utf8')
        const forced=query(`begin; set role neondb_owner; ${migration}\nselect 1/0; commit;`,true)
        notificationReadStateRollbackVerified=forced.status!==0
          && query("select count(*) from information_schema.columns where table_schema='public' and table_name='customer_notification_outbox' and column_name='read_at';").output==='0'
          && query("select (to_regclass('admin_actions_api.admin_notification_reads') is null and to_regclass('admin_actions_api.admin_support_ticket_views') is null)::text;").output==='true'
        query(`set role neondb_owner; ${migration}\nreset role;`)
      }else if(entry.tag==='0064_customer_acquisition'){
        const migration=readFileSync(resolve('drizzle',entry.tag+'.sql'),'utf8')
        // Model the established production owner for pre-existing identity tables
        // referenced by the new acquisition foreign keys and read model.
        query(`alter table public.users owner to neondb_owner;
          alter table public.customer_identities owner to neondb_owner;
          alter table public.customer_pending_identities owner to neondb_owner;`)
        const forced=query(`begin; set role neondb_owner; ${migration}\nselect 1/0; commit;`,true)
        acquisitionFoundationRollbackVerified=forced.status!==0
          && query("select (to_regclass('public.customer_acquisition_visitors') is null and to_regclass('public.customer_acquisition_touches') is null and to_regclass('public.customer_acquisition_pending_telegram') is null and to_regclass('public.customer_shopping_activity') is null)::text;").output==='true'
        query(`set role neondb_owner; ${migration}\nreset role;`)
      }else if(entry.tag==='0066_signed_in_home_promotions'){
        const migration=readFileSync(resolve('drizzle',entry.tag+'.sql'),'utf8')
        // Production's non-superuser migration owner can CREATE in public, but
        // the intended table owner cannot. Keep this precondition explicit.
        if(query("select has_schema_privilege('admin_action_executor','public','CREATE')::text;").output!=='false') {
          throw new Error('0066 fixture must start without executor CREATE on public')
        }
        query(`begin; set role neondb_owner; ${migration}\ncommit;`)
        if(query("select has_schema_privilege('admin_action_executor','public','CREATE')::text;").output!=='false') {
          throw new Error('0066 must restore executor CREATE on public')
        }
      }else if(entry.tag==='0075_customer_account_access_states'){
        query("insert into public.users(id,telegram_user_id,locale) values(390172,'390172','en'); set role admin_actions; select admin_actions_api.close_customer_account(390172,'Legacy closure before state migration','legacy-owner','owner@example.test','owner','legacy-close-390172','DELETE',true); reset role;")
        query(readFileSync(resolve('drizzle',entry.tag+'.sql'),'utf8'))
        if(query("select account_state from public.users where id=390172;").output!=='blocked') {
          throw new Error('0075 must preserve legacy closed accounts as blocked')
        }
      }else query(readFileSync(resolve('drizzle', entry.tag + '.sql'), 'utf8'))
    }
    query('grant usage on schema public to admin_readonly; grant select on all tables in schema public to admin_readonly; revoke all on admin_actions_api.withdrawal_allocation_payouts from admin_readonly;')
  }, 240000)
  afterAll(async () => {
    if (started) {
      stopDisposablePostgres(20)
      const stoppedByDeadline = Date.now() + 5000
      while (postgresServerRunning() && Date.now() < stoppedByDeadline) await new Promise(resolve => setTimeout(resolve, 100))
      if (postgresServerRunning()) throw new Error('Disposable PostgreSQL remained active after its bounded stop attempt; refusing to delete its cluster directory.')
    }
    started = false
    await cleanupTempCluster()
  }, 35000)
  beforeEach(() => {
    query(fixture)
  }, 20000)
  it('requires safe operational runtime-role bootstrap before applying 0053',()=>{
    expect(runtimeRoleBootstrapRequired).toBe(true)
    expect(runtimeRoleUpgradeApplied).toBe(true)
    expect(query("select (rolcanlogin and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)::text from pg_roles where rolname='cashly_runtime';").output).toBe('true')
    expect(query("select pg_get_userbyid(proowner)||'|'||prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)'::regprocedure;").output).toBe('admin_action_executor|true|search_path=pg_catalog, public, admin_actions_api')
    expect(query("select has_function_privilege('public','cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)','EXECUTE')::text;").output).toBe('false')
    expect(query("select has_function_privilege('cashly_runtime','cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)','EXECUTE')::text;").output).toBe('true')
  })
  it('upgrades legacy reconciliation history atomically without rewriting financial source rows',()=>{
    expect(reconciliationCenterRollbackVerified).toBe(true)
    expect(reconciliationCenterUpgradeApplied).toBe(true)
  })
  it('applies lifecycle notification triggers atomically with fixed-path definer security',()=>{
    expect(lifecycleNotificationsRollbackVerified).toBe(true)
    expect(lifecycleNotificationsUpgradeApplied).toBe(true)
    expect(query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname like 'enqueue_%_notification' and has_function_privilege('public',p.oid,'EXECUTE');").output).toBe('0')
    expect(query("select has_schema_privilege('admin_action_executor','public','CREATE')::text;").output).toBe('false')
  })
  it('applies 0063 transactionally with narrow read-state privileges and indexes',()=>{
    expect(notificationReadStateRollbackVerified).toBe(true)
    expect(query("select count(*) from pg_indexes where schemaname in('public','admin_actions_api') and indexname in('customer_notification_outbox_unread_user_idx','admin_notification_reads_notification_idx','admin_support_ticket_views_ticket_idx');").output).toBe('3')
    expect(query("select has_column_privilege('cashly_runtime','public.customer_notification_outbox','read_at','UPDATE')||'|'||has_table_privilege('admin_actions','admin_actions_api.admin_notification_reads','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('admin_readonly','admin_actions_api.admin_support_ticket_views','INSERT,UPDATE,DELETE');").output).toBe('false|false|false')
    expect(query("select has_function_privilege('cashly_runtime','cashly_runtime_api.mark_customer_notification_read(integer,integer)','EXECUTE')||'|'||has_function_privilege('admin_actions','admin_actions_api.mark_admin_notification_read(integer,text)','EXECUTE')||'|'||has_function_privilege('public','admin_actions_api.mark_admin_support_ticket_viewed(uuid,text,integer)','EXECUTE');").output).toBe('true|true|false')
  })
  it('applies 0064 transactionally with narrow acquisition privileges and canonical attribution',()=>{
    expect(acquisitionFoundationRollbackVerified).toBe(true)
    expect(query("select count(*) from pg_indexes where schemaname='public' and indexname in('customer_acquisition_visitors_user_idx','customer_acquisition_visitors_unlinked_expiry_idx','customer_acquisition_touches_user_fingerprint_unique','customer_acquisition_touches_visitor_fingerprint_unique','customer_acquisition_touches_user_first_idx','customer_acquisition_touches_user_latest_idx','customer_acquisition_pending_telegram_dedupe','customer_acquisition_pending_telegram_expiry_idx','customer_acquisition_pending_identity_idx','customer_shopping_activity_user_occurred_idx','customer_shopping_activity_occurred_idx');").output).toBe('11')
    expect(query("select has_table_privilege('cashly_runtime','public.customer_acquisition_visitors','SELECT,INSERT,UPDATE,DELETE')||'|'||has_table_privilege('admin_actions','public.customer_acquisition_touches','SELECT,INSERT,UPDATE,DELETE')||'|'||has_function_privilege('public','cashly_runtime_api.capture_web_acquisition(text,integer,text,text,text,text,text,text,text)','EXECUTE');").output).toBe('false|false|false')
    expect(query("select has_function_privilege('cashly_runtime','cashly_runtime_api.capture_web_acquisition(text,integer,text,text,text,text,text,text,text)','EXECUTE')||'|'||has_function_privilege('cashly_runtime','cashly_runtime_api.record_shopping_offer_generated(integer,text,integer)','EXECUTE');").output).toBe('true|true')
    expect(query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='cashly_runtime_api' and p.proname like '%acquisition%' and p.prosecdef and p.proconfig @> array['search_path=pg_catalog, cashly_runtime_api'];").output).toBe('6')

    query("insert into public.users(id,telegram_user_id) values(9064,'9906401'),(9065,'9906402') on conflict(id) do update set telegram_user_id=excluded.telegram_user_id;")
    query("insert into public.customer_identities(user_id,provider,provider_user_id,verified_at) values(9064,'telegram','9906401',now()),(9065,'telegram','9906402',now()) on conflict(user_id,provider) do update set provider_user_id=excluded.provider_user_id,verified_at=excluded.verified_at;")
    const token='A'.repeat(43)
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.capture_web_acquisition('${token}',null,'tiktok','paid_social','ramadan_2027',null,null,'/','tiktok.com'); reset role;`).output).toBe('captured')
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.capture_web_acquisition('${token}',null,'tiktok','paid_social','ramadan_2027',null,null,'/','tiktok.com'); reset role;`).output).toBe('captured')
    expect(query("select count(*)||'|'||(max(last_observed_at)>=min(first_observed_at))::text from public.customer_acquisition_touches where source='tiktok' and campaign='ramadan_2027';").output).toBe('1|true')
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.bind_web_acquisition('${token}',9064); reset role;`).output).toBe('bound')
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.bind_web_acquisition('${token}',9065); reset role;`).output).toBe('rotate_required')
    expect(query("select first_source||'|'||latest_meaningful_source from public.customer_acquisition_attribution where user_id=9064;").output).toBe('tiktok|tiktok')
    expect(query("set role cashly_runtime; select result_code from cashly_runtime_api.capture_telegram_acquisition('9999999',null,'telegram','telegram','expired_campaign'); reset role;").output).toBe('pending')
    query("update public.customer_acquisition_pending_telegram set first_observed_at=now()-interval '2 days',last_observed_at=now()-interval '2 days',expires_at=now()-interval '1 day' where telegram_user_id='9999999';")
    expect(query("set role cashly_runtime; select result_code from cashly_runtime_api.capture_telegram_acquisition('9906401',null,'tiktok','paid_social','telegram_campaign'); reset role;").output).toBe('pending')
    expect(query("select count(*) from public.customer_acquisition_pending_telegram where telegram_user_id='9999999';").output).toBe('0')
    expect(query("select u.telegram_user_id||'|'||i.provider_user_id from public.users u join public.customer_identities i on i.user_id=u.id and i.provider='telegram' where u.id=9064;").output).toBe('9906401|9906401')
    expect(query("set role admin_action_executor; select exists(select 1 from public.users u where u.id=9064 and (u.telegram_user_id='9906401' or exists(select 1 from public.customer_identities i where i.user_id=u.id and i.provider='telegram' and i.provider_user_id='9906401')))::text; reset role;").output).toBe('true')
    expect(query("set role cashly_runtime; select result_code from cashly_runtime_api.capture_telegram_acquisition('9906401',9064,'tiktok','paid_social','telegram_campaign'); reset role;").output).toBe('attached')
    expect(query("select count(*)||'|'||(select count(*) from public.customer_acquisition_pending_telegram where telegram_user_id='9906401') from public.customer_acquisition_touches where user_id=9064 and entry_channel='telegram';").output).toBe('1|0')
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.capture_web_acquisition('${'B'.repeat(43)}',9064,'direct','direct',null,null,null,'/app',null); reset role;`).output).toBe('captured')
    expect(query("select first_source||'|'||latest_meaningful_source||'|'||latest_meaningful_campaign from public.customer_acquisition_attribution where user_id=9064;").output).toBe('tiktok|tiktok|telegram_campaign')
    expect(query("set role admin_readonly; select first_source||'|'||latest_meaningful_source from public.customer_acquisition_attribution_at(9064,clock_timestamp()); reset role;").output).toBe('tiktok|tiktok')
    const pendingIdentityId=query(`insert into public.customer_pending_identities(token_hash,csrf_hash,provider,provider_user_id,locale,return_path,expires_at) values('${'C'.repeat(43)}','${'D'.repeat(43)}','telegram','9906402','en','/app',now()+interval '10 minutes') returning id;`).output
    expect(query("set role cashly_runtime; select result_code from cashly_runtime_api.capture_telegram_acquisition('9906402',null,'telegram','telegram','linked_campaign'); reset role;").output).toBe('pending')
    query(`set role cashly_runtime; select cashly_runtime_api.link_pending_telegram_acquisition('9906402',${pendingIdentityId}); reset role;`)
    expect(query(`select pending_identity_id::text from public.customer_acquisition_pending_telegram where telegram_user_id='9906402';`).output).toBe(pendingIdentityId)
    expect(query(`set role cashly_runtime; select attached_count from cashly_runtime_api.bind_pending_telegram_acquisition_by_identity(9065,${pendingIdentityId}); reset role;`).output).toBe('1')
    expect(query("select count(*)||'|'||(select count(*) from public.customer_acquisition_pending_telegram where telegram_user_id='9906402') from public.customer_acquisition_touches where user_id=9065 and campaign='linked_campaign';").output).toBe('1|0')
    expect(query("set role cashly_runtime; select cashly_runtime_api.record_shopping_offer_generated(9064,'web',2); reset role;").output).toMatch(/^\d+$/)
    expect(query("select event_type||'|'||entry_channel||'|'||offer_count from public.customer_shopping_activity where user_id=9064;").output).toBe('shopping_offer_generated|web|2')
    query(`delete from public.customer_pending_identities where id=${pendingIdentityId}; delete from public.customer_shopping_activity where user_id in(9064,9065); delete from public.customer_acquisition_touches where user_id in(9064,9065); delete from public.customer_acquisition_visitors where user_id in(9064,9065); delete from public.customer_identities where user_id in(9064,9065); delete from public.users where id in(9064,9065);`)
  })
  it('keeps customer read acknowledgement ownership-scoped, idempotent, and delivery-independent',()=>{
    query("delete from public.customer_notification_outbox; insert into public.customer_notification_outbox(user_id,event_type,dedupe_key,payload,status) values(1,'order_detected','read-state-user-1','{}','sent'),(2,'order_detected','read-state-user-2','{}','failed');")
    const ownId=query("select id from public.customer_notification_outbox where dedupe_key='read-state-user-1';").output
    const otherId=query("select id from public.customer_notification_outbox where dedupe_key='read-state-user-2';").output
    const first=query(`set role cashly_runtime; select result_code||'|'||(read_at is not null)::text from cashly_runtime_api.mark_customer_notification_read(1,${ownId}); reset role;`).output.split(/\r?\n/)[0]
    const firstTimestamp=query(`select read_at::text from public.customer_notification_outbox where id=${ownId};`).output
    expect(first).toBe('read|true')
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.mark_customer_notification_read(1,${ownId}); reset role;`).output.split(/\r?\n/)[0]).toBe('read')
    expect(query(`select read_at::text from public.customer_notification_outbox where id=${ownId};`).output).toBe(firstTimestamp)
    expect(query(`set role cashly_runtime; select result_code from cashly_runtime_api.mark_customer_notification_read(1,${otherId}); reset role;`).output.split(/\r?\n/)[0]).toBe('not_found')
    expect(query("select string_agg(status||'|'||(read_at is not null)::text,',' order by user_id) from public.customer_notification_outbox;").output).toBe('sent|true,failed|false')
  })
  it('isolates Admin notification and support read state per principal and preserves a concurrent customer reply',()=>{
    query(`delete from admin_actions_api.admin_notification_reads;delete from admin_actions_api.admin_support_ticket_views;delete from admin_actions_api.admin_principals;
      insert into admin_actions_api.admin_principals(normalized_email,access_subject,role,state,created_by_subject,created_by_email,created_by_role,bound_at) values
      ('read-a@example.invalid','read-principal-a','support','active','fixture','fixture@example.invalid','owner',now()),
      ('read-b@example.invalid','read-principal-b','support','active','fixture','fixture@example.invalid','owner',now());
      delete from public.customer_notification_outbox;delete from public.support_ticket_messages;delete from public.support_tickets;
      insert into public.customer_notification_outbox(user_id,event_type,dedupe_key,payload,status) values(1,'order_detected','admin-read-state','{}','pending');
      insert into public.support_tickets(id,user_id,web_reference,category,status,locale) values(1963,1,'10000000-0000-4000-8000-000000001963','other','waiting_staff','en');
      insert into public.support_ticket_messages(ticket_id,direction,source_message_id,body) values(1963,'customer_to_staff',196301,'First customer activity');`)
    const notificationId=query("select id from public.customer_notification_outbox where dedupe_key='admin-read-state';").output
    const firstMessageId=query("select id from public.support_ticket_messages where ticket_id=1963 and source_message_id=196301;").output
    expect(query("set role admin_readonly;select notifications::text||'|'||support::text from admin_actions_api.get_admin_unread_counts('read-principal-a');reset role;").output).toBe('1|1')
    expect(query(`set role admin_actions;select result_code from admin_actions_api.mark_admin_notification_read(${notificationId},'read-principal-a');select result_code from admin_actions_api.mark_admin_notification_read(${notificationId},'read-principal-a');select result_code from admin_actions_api.mark_admin_support_ticket_viewed('10000000-0000-4000-8000-000000001963','read-principal-a',${firstMessageId});reset role;`).output.split(/\r?\n/)).toEqual(['read','read','read'])
    expect(query("set role admin_readonly;select notifications::text||'|'||support::text from admin_actions_api.get_admin_unread_counts('read-principal-a');select notifications::text||'|'||support::text from admin_actions_api.get_admin_unread_counts('read-principal-b');reset role;").output.split(/\r?\n/)).toEqual(['0|0','1|1'])
    query("insert into public.support_ticket_messages(ticket_id,direction,source_message_id,body) values(1963,'staff_to_customer',196302,'Staff activity');")
    expect(query("set role admin_readonly;select support from admin_actions_api.get_admin_unread_counts('read-principal-a');reset role;").output).toBe('0')
    query("insert into public.support_ticket_messages(ticket_id,direction,source_message_id,body) values(1963,'customer_to_staff',196303,'Concurrent customer activity');")
    expect(query("set role admin_readonly;select support from admin_actions_api.get_admin_unread_counts('read-principal-a');reset role;").output).toBe('1')
  })
  it('applies 0054 with narrow, fixed-path identity authority and no direct runtime identity DML',()=>{
    expect(crossProviderIdentityUpgradeApplied).toBe(true)
    expect(query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='cashly_identity_api' and p.prosecdef and p.proconfig @> array['search_path=pg_catalog, public, cashly_identity_api'];").output).toBe('2')
    expect(query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='cashly_identity_api' and p.prosecdef and p.proconfig @> array['search_path=pg_catalog, public'];").output).toBe('6')
    expect(query("select has_schema_privilege('public','cashly_identity_api','USAGE')||'|'||has_function_privilege('public','cashly_identity_api.attach_identity(integer,text,text,text,text)','EXECUTE');").output).toBe('false|false')
    expect(query("select has_table_privilege('cashly_runtime','public.customer_pending_identities','INSERT')||'|'||has_table_privilege('cashly_runtime','public.customer_identities','UPDATE')||'|'||has_sequence_privilege('cashly_runtime','public.customer_pending_identities_id_seq','USAGE');").output).toBe('false|false|false')
    expect(query("select has_function_privilege('cashly_runtime','cashly_identity_api.attach_identity(integer,text,text,text,text)','EXECUTE')||'|'||has_function_privilege('cashly_runtime','cashly_identity_api.create_pending_customer(text,text)','EXECUTE');").output).toBe('true|true')
  })
  it('retains 0055 identity ownership after adding the narrow verified-email definer',()=>{
    expect(identityDefinerOwnershipRepairApplied).toBe(true)
    expect(query(`select count(*)||'|'||count(*) filter(where pg_get_userbyid(p.proowner)='admin_action_executor')
      ||'|'||count(*) filter(where p.prosecdef)
      ||'|'||count(*) filter(where exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) setting where setting like 'search_path=%'))
      ||'|'||count(*) filter(where has_function_privilege('cashly_runtime',p.oid,'EXECUTE'))
      ||'|'||count(*) filter(where has_function_privilege('public',p.oid,'EXECUTE'))
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='cashly_identity_api';`).output)
      .toBe('8|8|8|8|8|0')
    expect(query("select rolcanlogin::text from pg_roles where rolname='admin_action_executor';").output).toBe('false')
  })
  it('applies 0057 and 0060 with deterministic enabled defaults and least-privilege snapshot access',()=>{
    expect(query("select count(*)||'|'||count(*) filter(where enabled) from admin_actions_api.feature_control_versions where effective_to is null;").output).toBe('19|19')
    expect(query("select pg_get_userbyid(proowner)||'|'||prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='cashly_runtime_api.read_feature_controls()'::regprocedure;").output)
      .toBe('admin_action_executor|true|search_path=pg_catalog, admin_actions_api')
    expect(query("select has_function_privilege('cashly_runtime','cashly_runtime_api.read_feature_controls()','EXECUTE')||'|'||has_table_privilege('cashly_runtime','admin_actions_api.feature_control_versions','SELECT');").output).toBe('true|false')
    expect(query("select has_function_privilege('admin_readonly','admin_actions_api.read_feature_controls()','EXECUTE')||'|'||has_function_privilege('admin_actions','admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean)','EXECUTE');").output).toBe('true|true')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.read_feature_controls(); reset role;").output).toBe('19')
    expect(query("set role admin_actions; select count(*) from admin_actions_api.feature_control_versions; reset role;",true).status).not.toBe(0)
    expect(query("set role admin_readonly; select * from admin_actions_api.set_feature_control('SHOP_LINK_GENERATION',false,1,'reader','reader@example.invalid','operations','reader-request','reader-idempotency-0001','Unauthorized attempt',true); reset role;",true).status).not.toBe(0)
  })
  it('applies 0060 timed disables and automatic expiry with narrow grants and durable audit',()=>{
    const signature='admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean,integer)'
    expect(query(`select has_function_privilege('admin_actions','${signature}','EXECUTE')||'|'||has_function_privilege('admin_readonly','${signature}','EXECUTE')||'|'||has_function_privilege('public','${signature}','EXECUTE');`).output).toBe('true|false|false')
    expect(query("select pg_get_userbyid(proowner)||'|'||prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='cashly_runtime_api.expire_feature_controls()'::regprocedure;").output)
      .toBe('admin_action_executor|true|search_path=pg_catalog, admin_actions_api')
    expect(query("select has_function_privilege('cashly_runtime','cashly_runtime_api.expire_feature_controls()','EXECUTE')||'|'||has_function_privilege('admin_actions','cashly_runtime_api.expire_feature_controls()','EXECUTE')||'|'||has_function_privilege('public','cashly_runtime_api.expire_feature_controls()','EXECUTE');").output).toBe('true|false|false')
    const initial=Number(query("select id from admin_actions_api.feature_control_versions where feature_id='GOOGLE_SIGN_IN' and effective_to is null;").output)
    const disabled=query(`set role admin_actions; select result_code||'|'||(disabled_until is not null)::text||'|'||version::text from admin_actions_api.set_feature_control('GOOGLE_SIGN_IN',false,${initial},'operations-subject','operator@example.invalid','operations','d2-disable-request','d2-disable-idempotency-0001','Temporary auth incident',true,900); reset role;`).output.split(/\r?\n/)[0]
    expect(disabled).toMatch(/^updated\|true\|\d+$/)
    query("update admin_actions_api.feature_control_versions set effective_at=clock_timestamp()-interval '20 minutes',disabled_until=clock_timestamp()-interval '5 minutes' where feature_id='GOOGLE_SIGN_IN' and effective_to is null;")
    expect(query("set role cashly_runtime; select feature_id from cashly_runtime_api.expire_feature_controls(); reset role;").output).toBe('GOOGLE_SIGN_IN')
    expect(query("select enabled::text||'|'||(disabled_until is null)::text||'|'||transition_source from admin_actions_api.feature_control_versions where feature_id='GOOGLE_SIGN_IN' and effective_to is null;").output).toBe('true|true|automatic')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='feature_control.auto_reenabled' and target_reference='GOOGLE_SIGN_IN' and outcome='completed';").output).toBe('1')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.expire_feature_controls(); reset role;").output).toBe('0')
  })
  it('serializes versioned feature-control changes, idempotent retries, stale writes, and durable audit',()=>{
    const initial=Number(query("select id from admin_actions_api.feature_control_versions where feature_id='SHOP_LINK_GENERATION' and effective_to is null;").output)
    const call=`set role admin_actions; select result_code||'|'||enabled::text||'|'||version::text from admin_actions_api.set_feature_control('SHOP_LINK_GENERATION',false,${initial},'operations-subject','operator@example.invalid','operations','feature-request-1','feature-idempotency-0001','Pause provider link generation',true); reset role;`
    const updated=query(call).output.split(/\r?\n/)[0]
    expect(updated).toMatch(/^updated\|false\|\d+$/)
    const changedVersion=Number(updated.split('|')[2])
    expect(query(call).output.split(/\r?\n/)[0]).toBe(`duplicate|false|${changedVersion}`)
    const stale=query(`set role admin_actions; select result_code||'|'||version::text from admin_actions_api.set_feature_control('SHOP_LINK_GENERATION',true,${initial},'finance-subject','finance@example.invalid','finance','feature-request-2','feature-idempotency-0002','Concurrent stale control change',true); reset role;`).output.split(/\r?\n/)[0]
    expect(stale).toBe(`stale|${changedVersion}`)
    expect(query("select count(*)||'|'||count(*) filter(where outcome='completed')||'|'||count(*) filter(where outcome='rejected' and error_category='stale_version') from admin_actions_api.admin_action_audit where action_type='feature_control.change' and target_reference='SHOP_LINK_GENERATION';").output).toBe('2|1|1')
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_feature_control('SHOP_LINK_GENERATION',true,${changedVersion},'operations-subject','operator@example.invalid','operations','feature-request-3','feature-idempotency-0003','Restore normal link generation',true); reset role;`).output.split(/\r?\n/)[0]).toBe('updated')
  })
  it('creates or links exactly one canonical customer only through the verified identity API',async()=>{
    const financialBefore=query("select count(*)||'|'||coalesce(sum(cashback_amount),0)::text from public.cashback_items;").output
    const googleHash='h'.repeat(43), googleCsrf='i'.repeat(43)
    query(`set role cashly_runtime; select cashly_identity_api.create_pending_identity('${googleHash}','${googleCsrf}','google','google-new-subject',null,null,'ar','/app',now(),now()+interval '10 minutes'); reset role;`)
    const concurrent=await Promise.allSettled([
      concurrentQuery(`set role cashly_runtime; select user_id from cashly_identity_api.create_pending_customer('${googleHash}','google');`),
      concurrentQuery(`set role cashly_runtime; select user_id from cashly_identity_api.create_pending_customer('${googleHash}','google');`),
    ])
    expect(concurrent.filter(result=>result.status==='fulfilled')).toHaveLength(1)
    expect(query("select count(*) from public.customer_identities where provider='google' and provider_subject='google-new-subject';").output).toBe('1')
    expect(query("select count(*) from public.users u join public.customer_identities i on i.user_id=u.id where i.provider_subject='google-new-subject' and u.telegram_user_id is null;").output).toBe('1')

    const telegramCustomer=query("insert into public.users(telegram_user_id,locale) values('9000','fr') returning id;").output
    query(`select cashly_identity_api.attach_identity(${telegramCustomer},'telegram','telegram-existing-subject','9000','safe-name');`)
    const pendingId=query(`set role cashly_runtime; select cashly_identity_api.create_pending_identity('${'j'.repeat(43)}','${'k'.repeat(43)}','google','google-link-subject',null,null,'fr','/app',now(),now()+interval '10 minutes'); reset role;`).output
    expect(query(`set role cashly_runtime; select user_id from cashly_identity_api.link_pending_to_verified(${pendingId},'telegram','telegram-existing-subject','9000','safe-name'); reset role;`).output).toBe(telegramCustomer)
    expect(query(`select count(*) from public.customer_identities where user_id=${telegramCustomer} and provider in ('telegram','google');`).output).toBe('2')
    expect(query("select count(*)||'|'||coalesce(sum(cashback_amount),0)::text from public.cashback_items;").output).toBe(financialBefore)
  })
  it('fails closed when verified providers already belong to different canonical customers',()=>{
    const telegramCustomer=query("insert into public.users(telegram_user_id,locale) values('9100','ar') returning id;").output
    const googleCustomer=query("insert into public.users(telegram_user_id,locale) values(null,'en') returning id;").output
    query(`select cashly_identity_api.attach_identity(${telegramCustomer},'telegram','telegram-conflict-subject','9100',null);`)
    query(`select cashly_identity_api.attach_identity(${googleCustomer},'google','google-conflict-subject',null,null);`)
    const pendingId=query(`set role cashly_runtime; select cashly_identity_api.create_pending_identity('${'m'.repeat(43)}','${'n'.repeat(43)}','telegram','telegram-conflict-subject','9100',null,'ar','/app',now(),now()+interval '10 minutes'); reset role;`).output
    const conflict=query(`set role cashly_runtime; select * from cashly_identity_api.link_pending_to_verified(${pendingId},'google','google-conflict-subject',null,null); reset role;`,true)
    expect(conflict.status).not.toBe(0)
    expect(conflict.error).toContain('identities_belong_to_different_accounts')
    expect(query(`select count(*) from public.customer_identities where user_id=${telegramCustomer};`).output).toBe('1')
    expect(query(`select count(*) from public.customer_identities where user_id=${googleCustomer};`).output).toBe('1')
  })
  it('allows required runtime reads and hardened actions while denying privileged mutation',()=>{
    expect(query("set role cashly_runtime; select count(*) from public.users; reset role;").status).toBe(0)
    expect(query("set role cashly_runtime; update public.users set locale='fr' where id=1; reset role;").status).toBe(0)
    expect(query("select locale from public.users where id=1;").output).toBe('fr')
    expect(query("set role cashly_runtime; insert into public.customer_web_sessions(user_id,token_hash,csrf_hash,expires_at) values(1,repeat('a',43),repeat('c',43),now()+interval '1 hour'); reset role;").status).toBe(0)
    expect(query("set role cashly_runtime; insert into public.customer_oidc_flows(state_hash,verifier_hash,nonce_hash,return_path,created_at,expires_at) values(repeat('d',43),repeat('e',43),repeat('f',43),'/app',now(),now()+interval '5 minutes'); update public.customer_oidc_flows set consumed_at=now() where state_hash=repeat('d',43); delete from public.customer_oidc_flows where state_hash=repeat('d',43); reset role;").status).toBe(0)
    expect(query("set role cashly_runtime; insert into public.customer_web_handoffs(user_id,token_hash,return_path,created_at,expires_at) values(1,repeat('g',43),'/app',now(),now()+interval '5 minutes'); update public.customer_web_handoffs set consumed_at=now() where token_hash=repeat('g',43); reset role;").status).toBe(0)
    expect(query("select has_table_privilege('cashly_runtime','public.support_tickets','SELECT')||'|'||has_column_privilege('cashly_runtime','public.support_tickets','category','INSERT')||'|'||has_column_privilege('cashly_runtime','public.support_tickets','status','UPDATE')||'|'||has_table_privilege('cashly_runtime','public.support_tickets','DELETE');").output).toBe('true|true|true|false')

    query("delete from public.withdrawal_request_items; delete from public.withdrawal_payout_allocations; delete from public.withdrawal_requests; update public.cashback_items set state='available';")
    const minimumVersion=query("select version_id from admin_actions_api.business_setting_current_safe where setting_code='minimum_withdrawal_usd';").output
    const created=query(`set role cashly_runtime; select withdrawal_request_id||'|'||status||'|'||requested_amount_usd::text||'|'||item_count::text
      from cashly_runtime_api.create_withdrawal_request(1,null,
        '{"payoutMethod":"usdt_wallet","walletAddress":"SYNTHETIC-NOT-A-WALLET","walletNetwork":"TRC20"}'::jsonb,
        5.1250003,'runtime-role-key-0001',${minimumVersion}); reset role;`).output
    expect(created).toBe('1|requested|5.1250003|2')
    expect(query("select count(*)||'|'||count(*) filter(where state='reserved_for_withdrawal') from public.cashback_items;").output).toBe('2|2')

    for(const sql of [
      "update public.cashback_items set state='paid' where id=1",
      "update public.withdrawal_requests set requested_amount_usd=999 where id=1",
      "update public.withdrawal_payout_allocations set state='paid' where false",
      "update public.customer_web_sessions set user_id=2 where false",
      "update public.customer_oidc_flows set verifier_hash='forbidden' where false",
      "delete from public.customer_web_handoffs where false",
      "insert into public.funding_batches(batch_reference) values('forbidden')",
      "update admin_actions_api.business_setting_versions set numeric_value=1 where false",
      "insert into admin_actions_api.withdrawal_allocation_replacement_requests(withdrawal_id,original_allocation_id,customer_id,exact_amount_usd,status,requested_by_actor_type,requested_by_actor_reference,finance_reason,expires_at,request_reference) values(1,1,1,1,'pending_customer','x','x','x',now(),'x')",
      "select nextval('public.withdrawal_payout_allocations_id_seq')",
      "insert into drizzle.__drizzle_migrations(hash,created_at) values('forbidden',0)",
      "select * from admin_actions_api.admin_action_audit limit 1",
      "select * from admin_actions_api.business_setting_versions limit 1",
      "alter table public.users add column forbidden integer",
      "drop table public.funding_batches",
      "create role forbidden_runtime_child",
      "alter role cashly_runtime createdb",
    ]) expect(query('set role cashly_runtime;'+sql+'; reset role;',true).status,sql).not.toBe(0)
    query('set role cashly_runtime; grant select on public.users to public; reset role;',true)
    expect(query("select has_table_privilege('public','public.users','SELECT')::text;").output).toBe('false')
  })
  it('preserves the narrow replacement-role and sequence boundary',()=>{
    expect(query("select has_function_privilege('bot_replacement_actions','bot_actions_api.confirm_allocation_replacement_for_customer_id(integer,uuid,integer,jsonb,text)','EXECUTE')::text;").output).toBe('true')
    expect(query("select has_table_privilege('bot_replacement_actions','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE')::text;").output).toBe('false')
    expect(query("select has_sequence_privilege('bot_replacement_actions','public.withdrawal_payout_allocations_id_seq','USAGE')::text;").output).toBe('false')
    expect(query("select has_sequence_privilege('admin_action_executor','public.withdrawal_payout_allocations_id_seq','USAGE')::text;").output).toBe('true')
  })
  it('finds zero SECURITY DEFINER owner, search-path, or PUBLIC-execution deviations',()=>{
    const deviations=query(`select coalesce(string_agg(
        n.nspname||'.'||p.proname||':owner_login='||owner_role.rolcanlogin::text
        ||':fixed_path='||(exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) setting where setting like 'search_path=%'))::text
        ||':public_execute='||coalesce((select bool_or(x.privilege_type='EXECUTE')
          from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee=0),false)::text,
        ',' order by n.nspname,p.proname),'') from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      join pg_roles owner_role on owner_role.oid=p.proowner
      where p.prosecdef and n.nspname in (
        'public','admin_actions_api','order_reconciliation_api','operations_api',
        'bot_actions_api','cashly_runtime_api','cashly_identity_api'
      ) and (
        owner_role.rolcanlogin
        or not exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) setting where setting like 'search_path=%')
        or coalesce((select bool_or(x.privilege_type='EXECUTE')
          from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee=0),false)
      );`).output
    expect(deviations).toBe('')
  })
  it('executes the scheduled-work and empty-notification fast paths against PostgreSQL', async () => {
    await expect(inspectScheduledOrderWork({ DATABASE_URL: 'never-used' }))
      .resolves.toEqual({ awaitingClaims: true, pendingClaims: false, pendingCashbackItems: false })
    query("update cashback_claims set status='pending' where id=1;")
    await expect(inspectScheduledOrderWork({ DATABASE_URL: 'never-used' }))
      .resolves.toEqual({ awaitingClaims: false, pendingClaims: true, pendingCashbackItems: false })
    query("update cashback_claims set status='cancelled' where id=1;")
    await expect(inspectScheduledOrderWork({ DATABASE_URL: 'never-used' }))
      .resolves.toEqual({ awaitingClaims: false, pendingClaims: false, pendingCashbackItems: false })
    await expect(deliverCustomerNotifications({ DATABASE_URL: 'never-used', TELEGRAM_BOT_TOKEN: 'not-used' }))
      .resolves.toEqual({ sent: 0, pending: 0 })
  })
  it('changes only request processing fields, preserving exact amounts and reservation', () => {
    const before = query("select md5(string_agg(row_to_json(ci)::text,'|' order by id)) from public.cashback_items ci;").output
    expect(query(call()).output).toBe('processing_started')
    expect(query("select status || '|' || requested_amount_usd::text || '|' || (processing_at is not null)::text from public.withdrawal_requests;").output).toBe('processing|5.1250003|true')
    expect(query("select md5(string_agg(row_to_json(ci)::text,'|' order by id)) from public.cashback_items ci;").output).toBe(before)
    expect(query('select count(*) from public.withdrawal_payouts;').output).toBe('0')
    expect(query("select count(*) from public.customer_notification_outbox where event_type='withdrawal_processing';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where outcome='completed';").output).toBe('1')
    expect(query("select status from admin_actions_api.admin_action_idempotency;").output).toBe('completed')
    const audit = query("select before_state || '|' || after_state from admin_actions_api.admin_action_audit;").output
    expect(audit).toBe('status=requested;amount_usd=5.1250003|status=processing;amount_usd=5.1250003')
    expect(audit).not.toContain('SYNTHETIC-NOT-A-WALLET')
  })
  it('rolls back withdrawal processing when its required lifecycle notification cannot enqueue',()=>{
    query("alter table public.customer_notification_outbox add constraint test_processing_notification_failure check(event_type <> 'withdrawal_processing');")
    expect(query(call(),true).status).not.toBe(0)
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('requested')
    expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='withdrawal.start_processing';").output).toBe('0')
    query('alter table public.customer_notification_outbox drop constraint test_processing_notification_failure;')
  })
  it('rolls back claim expiry with no outbox row when enqueue fails',()=>{
    query("delete from public.customer_notification_outbox; update public.cashback_claims set status='awaiting_order' where id=1;")
    query("alter table public.customer_notification_outbox add constraint test_expiry_notification_failure check(event_type <> 'order_verification_expired');")
    expect(query("update public.cashback_claims set status='expired_unverified' where id=1;",true).status).not.toBe(0)
    expect(query("select status from public.cashback_claims where id=1;").output).toBe('awaiting_order')
    expect(query('select count(*) from public.customer_notification_outbox;').output).toBe('0')
    query('alter table public.customer_notification_outbox drop constraint test_expiry_notification_failure;')
  })
  it('executes the actual detail SELECTs against the migrated schema before and after processing', async () => {
    const before = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(before).toMatchObject({ startProcessingEligible: true, mappedSnapshotTotalUsd: '5.1250003', payoutExists: false })
    query(call())
    const after = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(after).toMatchObject({ status: 'processing', startProcessingEligible: false })
    expect(after?.mappedItems.every(item => item.state === 'reserved_for_withdrawal')).toBe(true)
    expect(after?.actionHistory).toHaveLength(1)
    expect(JSON.stringify(after)).not.toContain('SYNTHETIC-NOT-A-WALLET')
  })
  it('executes the allocation-aware withdrawal list SELECT against the migrated schema', async () => {
    const result = await listWithdrawals({ page: 1, limit: 25 }, { DATABASE_URL: 'never-used' })
    expect(result).toMatchObject({ page: 1, limit: 25, total: 1 })
    expect(result.items[0]).toMatchObject({
      id: 1, allocationCount: 0, methodSummary: null,
      amountUsd: '5.1250003', destination: '\u2022\u2022\u2022\u2022LLET',
    })
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC-NOT-A-WALLET')
  })
  it('executes customer summary, exact balances, warnings and every paginated support section against PostgreSQL',async()=>{
    const overview=await getUserDetail(1,{DATABASE_URL:'never-used'})
    expect(overview).toMatchObject({id:1,orderCount:1,providerOrderCount:2,cashbackCount:2,withdrawalCount:1})
    expect(overview?.balances).toContainEqual({currency:'USD',state:'reserved_for_withdrawal',itemCount:2,amount:'5.1250003'})
    const expected=['orders','cashback','funding','withdrawals','notifications','reconciliation','timeline'] as const
    for(const section of expected){
      const result=await listCustomerSupportSection(1,section,{page:1,limit:25},{DATABASE_URL:'never-used'})
      expect(result).not.toBeNull()
      expect(result?.page).toBe(1)
    }
    const withdrawals=await listCustomerSupportSection(1,'withdrawals',{page:1,limit:25},{DATABASE_URL:'never-used'})
    expect(withdrawals?.items[0]).toMatchObject({id:1,amount:'5.1250003',cashback_item_count:2})
    expect(JSON.stringify(overview)+JSON.stringify(withdrawals)).not.toContain('SYNTHETIC-NOT-A-WALLET')
    expect(await listCustomerSupportSection(999,'timeline',{page:1,limit:25},{DATABASE_URL:'never-used'})).toBeNull()
  })
  it('executes the existing customer reservation SQL atomically and produces exact mappings', async () => {
    query("delete from public.withdrawal_request_items; delete from public.withdrawal_requests; update public.cashback_items set state='available';")
    const reservation = await createWithdrawalRequest({ userId: 1, destination: { payoutMethod: 'usdt_wallet', walletAddress: 'SYNTHETIC-NOT-A-WALLET', walletNetwork: 'SYNTHETIC' } }, { DATABASE_URL: 'never-used' })
    expect(reservation).toMatchObject({ successful: true, requestedAmountUsd: '5.1250003', reservedItemCount: 2 })
    expect(query('select sum(cashback_amount_usd)::text from public.withdrawal_request_items;').output).toBe('5.1250003')
    expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
  })
  it('creates a split withdrawal only when allocations exactly consume the full balance', async () => {
    query("delete from public.withdrawal_request_items; delete from public.withdrawal_requests; update public.cashback_items set state='available';")
    const reservation = await createWithdrawalRequest({ userId: 1, expectedAmountUsd: '5.1250003', allocations: [
      { paymentMethodId: 1, amountUsd: '3.1250001', destinationType: 'usdt_wallet', destinationData: { walletNetwork: 'TRC20', walletAddress: 'SYNTHETIC-NOT-A-WALLET' } },
      { paymentMethodId: 2, amountUsd: '2.0000002', destinationType: 'mobile_topup', destinationData: { phoneNumber: '0000000000', mobileOperator: 'SYNTHETIC' } },
    ] }, { DATABASE_URL: 'never-used' })
    expect(reservation).toMatchObject({ successful: true, requestedAmountUsd: '5.1250003', reservedItemCount: 2 })
    expect(query("select allocation_model || '|' || payout_method from public.withdrawal_requests;").output).toBe('split|allocations')
    expect(query('select count(*)::text || \'|\' || sum(amount_usd)::text from public.withdrawal_payout_allocations;').output).toBe('2|5.1250003')
    expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
    const splitId=query('select id from public.withdrawal_requests;').output
    const beforeProcessing=await getWithdrawalDetail(Number(splitId),{ DATABASE_URL:'never-used' })
    expect(beforeProcessing?.allocationSummary).toMatchObject({
      valid:true,allocatedTotalUsd:'5.1250003',remainingUnallocatedUsd:'0',reservedCashbackUsd:'5.1250003',
      stateSummary:'All payout legs are pending',
    })
    expect(beforeProcessing?.allocations).toHaveLength(2)
    expect(beforeProcessing?.allocations.every(item=>item.destinationSnapshotValid)).toBe(true)
    expect(JSON.stringify(beforeProcessing)).not.toContain('SYNTHETIC-NOT-A-WALLET')
    expect(query(`set role admin_actions; select result_code from admin_actions_api.start_withdrawal_processing(${splitId}, 'test-actor', 'operator@example.invalid', 'operations', 'test-correlation', 'split-start-key-0000001', 'Begin synthetic split processing');`).output).toBe('processing_started')
    expect(query("select count(*) from public.withdrawal_payout_allocations where state='processing';").output).toBe('2')
    expect(query('select count(*) from public.withdrawal_payouts;').output).toBe('0')
    const afterProcessing=await getWithdrawalDetail(Number(splitId),{ DATABASE_URL:'never-used' })
    expect(afterProcessing?.allocationSummary).toMatchObject({
      valid:true,stateSummary:'All payout legs are processing',
    })
    expect(afterProcessing?.allocations.every(item=>item.processingAt!==null)).toBe(true)
  })
  it('reserves a manual withdrawal with an immutable versioned destination snapshot', async () => {
    query("delete from public.withdrawal_request_items; delete from public.withdrawal_requests; update public.cashback_items set state='available';")
    query(`insert into public.withdrawal_payment_methods
      (code,display_name,enabled,payout_currency,display_order,minimum_allocation_usd,
       destination_type,customer_instructions,customer_presentation)
      values('manual_request','Manual payout',true,'DZD',30,0.01,
        'manual_payout','Enter payout details','${manualPresentation}'::jsonb)
      on conflict(code) do update set enabled=true,customer_presentation=excluded.customer_presentation;`)
    const id = Number(query("select id from public.withdrawal_payment_methods where code='manual_request';").output)
    const allocations = JSON.stringify([{ payment_method_id: id, amount_usd: '5.1250003',
      presentation_revision: 1, destination_data: { accountName: 'Synthetic Name', accountNumber: '001234' } }]).replace(/'/g, "''")
    const minimumVersion = query("select version_id from admin_actions_api.business_setting_current_safe where setting_code='minimum_withdrawal_usd';").output
    expect(query(`set role cashly_runtime; select status from cashly_runtime_api.create_withdrawal_request(
      1,'${allocations.replace('"presentation_revision":1','"presentation_revision":2')}'::jsonb,
      null::jsonb,5.1250003::numeric,null::text,${minimumVersion}::bigint);`, true).status).not.toBe(0)
    expect(query("select count(*) from public.withdrawal_requests;").output).toBe('0')
    expect(query(`set role cashly_runtime; select status from cashly_runtime_api.create_withdrawal_request(
      1,'${allocations}'::jsonb,null::jsonb,5.1250003::numeric,null::text,${minimumVersion}::bigint);`).output).toBe('requested')
    expect(query("select destination_type_snapshot || '|' || payout_currency_snapshot || '|' || destination_schema_revision_snapshot || '|' || (destination_schema_snapshot->>'version') from public.withdrawal_payout_allocations;").output).toBe('manual_payout|DZD|1|2')
    expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
    expect(query("update public.withdrawal_payment_methods set customer_presentation=null,enabled=false where code='manual_request';").status).toBe(0)
    expect(query("select destination_schema_snapshot->'fields'->0->'label'->>'en' from public.withdrawal_payout_allocations;").output).toBe('Name')
  })
  it('creates a disabled manual Draft and enables it only after a valid localized field schema', () => {
    const created = query("set role admin_actions; select result_code from admin_actions_api.configure_manual_withdrawal_method('create',null,'manual_builder','Manual builder','DZD',30,5,null,'Enter destination','Manual payment only','finance-actor','finance@example.invalid','finance','manual-builder-create','manual-builder-create-key-0001','Create manual payout Draft');").output
    expect(created).toBe('created')
    const id = query("select id from public.withdrawal_payment_methods where code='manual_builder';").output
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_manual_withdrawal_method_enabled(${id},true,'finance-actor','finance@example.invalid','finance','manual-builder-enable','manual-builder-enable-key-0001','Enable manual payout');`).output).toBe('conflict')
    expect(query(`set role admin_actions; select result_code from admin_actions_api.configure_withdrawal_method_presentation(${id},'${manualPresentation}'::jsonb,'finance-actor','finance@example.invalid','finance','manual-builder-form','manual-builder-form-key-000001','Configure localized customer form');`).output).toBe('updated')
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_manual_withdrawal_method_enabled(${id},true,'finance-actor','finance@example.invalid','finance','manual-builder-enable','manual-builder-enable-key-0002','Enable manual payout');`).output).toBe('enabled')
    expect(query("select destination_type || '|' || payout_currency || '|' || enabled::text || '|' || customer_presentation_revision from public.withdrawal_payment_methods where code='manual_builder';").output).toBe('manual_payout|DZD|true|2')
    expect(query("set role admin_actions; update public.withdrawal_payment_methods set enabled=false where code='manual_builder';", true).status).not.toBe(0)
  })
  it.each(['DZD', 'USD'])('enables a newly created %s manual method with one required rip field', currency => {
    const code = `ccp_baridimob_${currency.toLowerCase()}`
    const schema = JSON.stringify({
      version: 2,
      name: { ar: 'بريدي موب', en: 'BaridiMob', fr: 'BaridiMob' },
      instructions: { ar: 'أدخل بيانات الحساب', en: 'Enter account details', fr: 'Saisissez les coordonnées' },
      fields: [{ key: 'rip', order: 10, required: true, type: 'text', validation: 'plain_text',
        label: { ar: 'رقم الحساب', en: 'Account number', fr: 'Numéro de compte' },
        help: { ar: 'أدخل رقم الحساب', en: 'Enter account number', fr: 'Saisissez le numéro' } }],
    }).replace(/'/g, "''")
    expect(query(`set role admin_actions; select result_code from admin_actions_api.configure_manual_withdrawal_method('create',null,'${code}','BaridiMob','${currency}',30,5,null,'Enter destination','Manual payment only','finance-actor','finance@example.invalid','finance','${code}-create','${code}-create-key-0001','Create manual payout Draft');`).output).toBe('created')
    const id = query(`select id from public.withdrawal_payment_methods where code='${code}';`).output
    expect(query(`set role admin_actions; select result_code from admin_actions_api.configure_withdrawal_method_presentation(${id},'${schema}'::jsonb,'finance-actor','finance@example.invalid','finance','${code}-form','${code}-form-key-000001','Configure customer form');`).output).toBe('updated')
    expect(query(`select destination_type || '|' || payout_currency || '|' || enabled::text || '|' || customer_presentation_revision::text || '|' || (customer_presentation->'fields'->0->>'key') from public.withdrawal_payment_methods where id=${id};`).output).toBe(`manual_payout|${currency}|false|2|rip`)
    expect(query(`select code || '|' || minimum_allocation_usd::text || '|' || coalesce(maximum_allocation_usd::text,'none') || '|' || display_order::text || '|' || (customer_presentation->'name'->>'en') || '|' || (customer_presentation->'fields'->0->'label'->>'fr') from public.withdrawal_payment_methods where id=${id};`).output)
      .toBe(`${code}|5|none|30|BaridiMob|Numéro de compte`)
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_manual_withdrawal_method_enabled(${id},true,'finance-actor','finance@example.invalid','finance','${code}-enable','${code}-enable-key-0001','Enable manual payout');`).output).toBe('enabled')
    expect(query(`select enabled::text from public.withdrawal_payment_methods where id=${id};`).output).toBe('true')
  })
  it('rejects under-allocation and disabled methods without reserving cashback', async () => {
    query("delete from public.withdrawal_request_items; delete from public.withdrawal_requests; update public.cashback_items set state='available';")
    await createWithdrawalRequest({ userId: 1, expectedAmountUsd: '5.1250003', allocations: [
      { paymentMethodId: 1, amountUsd: '5.12', destinationType: 'usdt_wallet', destinationData: { walletNetwork: 'TRC20', walletAddress: 'SYNTHETIC-NOT-A-WALLET' } },
    ] }, { DATABASE_URL: 'never-used' }).catch(()=>null)
    expect(query('select count(*) from public.withdrawal_requests;').output).toBe('0')
    query("update public.withdrawal_payment_methods set enabled=false where id=1;")
    await createWithdrawalRequest({ userId: 1, expectedAmountUsd: '5.1250003', allocations: [
      { paymentMethodId: 1, amountUsd: '5.1250003', destinationType: 'usdt_wallet', destinationData: { walletNetwork: 'TRC20', walletAddress: 'SYNTHETIC-NOT-A-WALLET' } },
    ] }, { DATABASE_URL: 'never-used' }).catch(()=>null)
    expect(query('select count(*) from public.withdrawal_requests;').output).toBe('0')
    expect(query("select count(*) from public.cashback_items where state='available';").output).toBe('2')
  })
  it('rejects duplicate methods before any database reservation', async () => {
    query("delete from public.withdrawal_request_items; delete from public.withdrawal_requests; update public.cashback_items set state='available';")
    const allocation = { paymentMethodId: 1, amountUsd: '2.56250015', destinationType: 'usdt_wallet' as const, destinationData: { walletNetwork: 'TRC20', walletAddress: 'SYNTHETIC-NOT-A-WALLET' } }
    await expect(createWithdrawalRequest({ userId: 1, allocations: [allocation, allocation] }, { DATABASE_URL: 'never-used' })).rejects.toThrow()
    expect(query('select count(*) from public.withdrawal_requests;').output).toBe('0')
  })
  it('configures methods only through finance action functions and creates them disabled', () => {
    const created=query("set role admin_actions; select result_code from admin_actions_api.configure_withdrawal_method('create',null,'future_account','Future Account','USD',30,0.01,null,'account_identifier','Provide an account identifier.','Verify the account identifier.','finance-actor','finance@example.invalid','finance','method-create-correlation','method-create-key-00000001','Add a future disabled method');").output
    expect(created).toBe('created')
    expect(query("select enabled::text from public.withdrawal_payment_methods where code='future_account';").output).toBe('false')
    const id=query("select id from public.withdrawal_payment_methods where code='future_account';").output
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_withdrawal_method_enabled(${id},true,'finance-actor','finance@example.invalid','finance','method-enable-correlation','method-enable-key-00000001','Attempt unsupported enable');`).output).toBe('conflict')
    expect(query("set role admin_actions; update public.withdrawal_payment_methods set enabled=true where code='future_account';",true).status).not.toBe(0)
  })
  it('backfills localized processor forms and keeps unsupported drafts unenableable', () => {
    expect(query("select public.valid_withdrawal_method_presentation(customer_presentation,destination_type)::text from public.withdrawal_payment_methods where code='usdt_wallet';").output).toBe('true')
    expect(query("select public.valid_withdrawal_method_presentation(customer_presentation,destination_type)::text from public.withdrawal_payment_methods where code='mobile_topup';").output).toBe('true')
    expect(query("select public.valid_withdrawal_method_presentation(null,'account_identifier')::text;").output).toBe('false')
    expect(query("select public.valid_withdrawal_method_presentation('{\"version\":1,\"name\":{},\"instructions\":{},\"fields\":[]}'::jsonb,'usdt_wallet')::text;").output).toBe('false')
    expect(query("select has_function_privilege('public','admin_actions_api.configure_withdrawal_method_presentation(integer,jsonb,text,text,text,text,text,text)','EXECUTE');").output).toBe('f')
    expect(query("set role admin_actions; update public.withdrawal_payment_methods set customer_presentation='{}'::jsonb where code='usdt_wallet';",true).status).not.toBe(0)
    expect(query("update public.withdrawal_payment_methods set destination_type='mobile_topup' where code='usdt_wallet';",true).status).not.toBe(0)
  })
  it('keeps PUBLIC execution revoked and admin_readonly non-mutating for method configuration', () => {
    expect(query("set role admin_readonly; update public.withdrawal_payment_methods set enabled=false where code='usdt_wallet';",true).status).not.toBe(0)
    expect(query("set role admin_actions; update public.withdrawal_payment_methods set enabled=false where code='usdt_wallet';",true).status).not.toBe(0)
    expect(query("select has_function_privilege('public','admin_actions_api.configure_withdrawal_method(text,integer,text,text,text,integer,numeric,numeric,text,text,text,text,text,text,text,text,text)','EXECUTE');").output).toBe('f')
  })
  it('rolls back existing reservation when mapping insertion fails', async () => {
    query("delete from public.withdrawal_request_items; delete from public.withdrawal_requests; update public.cashback_items set state='available'; alter table public.withdrawal_request_items add constraint simulated_mapping_failure check(cashback_amount_usd < 0);")
    try {
      await expect(createWithdrawalRequest({ userId: 1, destination: { payoutMethod: 'usdt_wallet', walletAddress: 'SYNTHETIC-NOT-A-WALLET', walletNetwork: 'SYNTHETIC' } }, { DATABASE_URL: 'never-used' })).rejects.toThrow()
      expect(query('select count(*) from public.withdrawal_requests;').output).toBe('0')
      expect(query("select count(*) from public.cashback_items where state='available';").output).toBe('2')
    } finally { query('alter table public.withdrawal_request_items drop constraint simulated_mapping_failure;') }
  })
  it('replays the same committed request without another transition or audit', () => {
    query(call())
    expect(query(call()).output).toBe('duplicate')
    expect(query(call('request-key-00000002', 'other-admin')).output).toBe('conflict')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where outcome='completed';").output).toBe('1')
  })
  it.each(['processing','paid','rejected','failed','cancelled','unknown'])('denies %s', status => {
    query(`update public.withdrawal_requests set status='${status}';`)
    expect(query(call()).output).toBe('conflict')
    expect(query('select status from public.withdrawal_requests;').output).toBe(status)
  })
  it.each([
    'delete from public.withdrawal_request_items;',
    'update public.cashback_claims set user_id=2;',
    "update public.cashback_items set state='available' where id=1;",
    'update public.withdrawal_request_items set cashback_amount_usd=9 where cashback_item_id=1;',
    "update public.cashback_items set source_currency='EUR' where id=1;",
    'update public.cashback_items set cashback_amount=9 where id=1;',
    "update public.withdrawal_requests set wallet_address=null;",
    "update public.withdrawal_requests set payout_method='unsupported';",
    "insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method,phone_number) values(2,2,'requested',3.1250001,'mobile_topup','0000000000'); insert into public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd) values(2,1,3.1250001);",
    "insert into public.withdrawal_payouts(withdrawal_request_id,payout_method,accounting_amount_usd,actual_payout_currency,actual_payout_amount,processed_by_admin_telegram_user_id,paid_at) values(1,'usdt_wallet',5.1250003,'USD',5.1250003,'SYNTHETIC-ADMIN',now());",
  ])('rejects inconsistent reservation without mutation: %s', sql => {
    query(sql)
    expect(query(call()).output).toBe('conflict')
    expect(query('select status from public.withdrawal_requests where id=1;').output).toBe('requested')
  })
  it('accepts zero-value mapped items consistently with existing reservation semantics', () => {
    query('update public.cashback_items set cashback_amount=0 where id=2; update public.withdrawal_request_items set cashback_amount_usd=0 where cashback_item_id=2; update public.withdrawal_requests set requested_amount_usd=3.1250001;')
    expect(query(call()).output).toBe('processing_started')
  })
  it('permits a supported synthetic mobile destination without sending anything', () => {
    query("update public.withdrawal_requests set payout_method='mobile_topup',phone_number='0000000000',wallet_address=null,wallet_network=null;")
    expect(query(call()).output).toBe('processing_started')
  })
  it('returns 404 and preserves rejected replay semantics', () => {
    query('delete from public.withdrawal_request_items; delete from public.withdrawal_requests;')
    expect(query(call()).output).toBe('not_found')
    expect(query(call()).output).toBe('not_found')
  })
  it('serializes concurrent administrators with different keys', async () => {
    const results = await Promise.all([concurrentQuery(call('request-key-concurrent1','admin-one')), concurrentQuery(call('request-key-concurrent2','admin-two'))])
    expect(results.sort()).toEqual(['conflict','processing_started'])
    expect(query("select count(*) from admin_actions_api.admin_action_audit where outcome='completed';").output).toBe('1')
  })
  it('serializes simultaneous replay from two tabs', async () => {
    const results = await Promise.all([concurrentQuery(call()), concurrentQuery(call())])
    expect(results.sort()).toEqual(['duplicate','processing_started'])
  })
  it('rolls back processing and idempotency when atomic audit insertion fails', () => {
    query("alter table admin_actions_api.admin_action_audit add constraint simulated_audit_failure check(action_type <> 'withdrawal.start_processing');")
    try {
      expect(query(call(), true).status).not.toBe(0)
      expect(query('select status from public.withdrawal_requests;').output).toBe('requested')
      expect(query('select count(*) from admin_actions_api.admin_action_idempotency;').output).toBe('0')
    } finally { query('alter table admin_actions_api.admin_action_audit drop constraint simulated_audit_failure;') }
  })
  it.each(['admin_actions','admin_readonly'])('%s cannot directly mutate application or audit tables', role => {
    for (const sql of [
      "update public.withdrawal_requests set status='processing' where false;",
      "update public.cashback_items set state='paid' where false;",
      'delete from public.withdrawal_requests where false;',
      'truncate public.withdrawal_requests;',
      "insert into public.withdrawal_requests(user_id,requested_amount_usd,payout_method) select 1,5,'usdt_wallet' where false;",
      'update admin_actions_api.admin_action_audit set reason=null where false;',
      'delete from admin_actions_api.admin_action_audit where false;',
      'truncate admin_actions_api.admin_action_audit;',
    ]) expect(query('set role ' + role + ';' + sql, true).status).not.toBe(0)
  })
  it('read role sees only the safe audit view; PUBLIC cannot execute the action', () => {
    query(call())
    expect(query('set role admin_readonly; select count(*) from admin_actions_api.withdrawal_action_audit_safe;').output).toBe('1')
    expect(query('set role admin_readonly; select count(*) from admin_actions_api.admin_action_audit;', true).status).not.toBe(0)
    expect(query("select has_function_privilege('public','admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text)','EXECUTE');").output).toBe('f')
  })
  it('atomically rejects, releases only mapped cashback, audits, finalizes idempotency, and queues the existing notification', () => {
    query("insert into public.cashback_claims(id,order_id,user_id) values(2,'SYNTHETIC-ORDER-2',2); insert into public.affiliate_orders(sub_order_id,order_id,order_status) values('SYNTHETIC-ITEM-3','SYNTHETIC-ORDER-2','Completed'); insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,cashback_amount) values(3,2,'SYNTHETIC-ITEM-3','reserved_for_withdrawal',3000,'USD',9.0000004);")
    expect(query(rejectCall()).output).toBe('withdrawal_rejected')
    expect(query("select status || '|' || requested_amount_usd::text || '|' || (rejected_at is not null)::text from public.withdrawal_requests where id=1;").output).toBe('rejected|5.1250003|true')
    expect(query("select string_agg(id::text || ':' || state,',' order by id) from public.cashback_items;").output).toBe('1:available,2:available,3:reserved_for_withdrawal')
    expect(query('select sum(cashback_amount)::text from public.cashback_items where id in (1,2);').output).toBe('5.1250003')
    expect(query('select count(*) from public.withdrawal_payouts;').output).toBe('0')
    expect(query("select event_type || '|' || dedupe_key || '|' || (payload::jsonb->>'amount') || '|' || (payload::jsonb->>'currency') from public.customer_notification_outbox;").output).toBe('withdrawal_rejected|withdrawal_rejected:1|5.1250003|USD')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.reject' and outcome='completed';").output).toBe('1')
    expect(query("select status from admin_actions_api.admin_action_idempotency where action_type='withdrawal.reject';").output).toBe('completed')
    const audit = query("select before_state || '|' || after_state from admin_actions_api.admin_action_audit where action_type='withdrawal.reject';").output
    expect(audit).toContain('status=requested;amount_usd=5.1250003;mapped_items=2')
    expect(audit).toContain('status=rejected;released_amount_usd=5.1250003;released_items=2;notification_queued=true')
    expect(audit).not.toContain('SYNTHETIC-NOT-A-WALLET')
    expect(query("select payload from public.customer_notification_outbox;").output).not.toContain('SYNTHETIC')
  })
  it('shows authoritative rejection state and both safe action types in the detail model', async () => {
    const before = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(before).toMatchObject({ rejectionEligible: true, cashbackReleased: false, rejectedAt: null })
    query(rejectCall())
    const after = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(after).toMatchObject({ status: 'rejected', rejectionEligible: false, cashbackReleased: true })
    expect(after?.rejectedAt).toBeTruthy()
    expect(after?.mappedItems.every(item => item.state === 'available')).toBe(true)
    expect(after?.actionHistory[0].actionType).toBe('withdrawal.reject')
    expect(JSON.stringify(after)).not.toContain('SYNTHETIC-NOT-A-WALLET')
  })
  it('replays one rejection without another release, outbox event, or successful audit', () => {
    expect(query(rejectCall()).output).toBe('withdrawal_rejected')
    expect(query(rejectCall()).output).toBe('duplicate')
    expect(query(rejectCall('reject-key-000000002', 'other-finance')).output).toBe('conflict')
    expect(query("select count(*) from public.customer_notification_outbox where dedupe_key='withdrawal_rejected:1';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.reject' and outcome='completed';").output).toBe('1')
  })
  it.each(['processing','paid','rejected','failed','cancelled','unknown'])('denies rejection from %s', status => {
    query(`update public.withdrawal_requests set status='${status}';`)
    expect(query(rejectCall()).output).toBe('conflict')
    expect(query("select count(*) from public.cashback_items where state='available';").output).toBe('0')
    expect(query("select count(*) from public.customer_notification_outbox where event_type='withdrawal_rejected';").output).toBe('0')
  })
  it.each([
    'delete from public.withdrawal_request_items;',
    'update public.cashback_claims set user_id=2;',
    "update public.cashback_items set state='available' where id=1;",
    'update public.withdrawal_request_items set cashback_amount_usd=9 where cashback_item_id=1;',
    "update public.cashback_items set source_currency='EUR' where id=1;",
    'update public.cashback_items set cashback_amount=9 where id=1;',
    "insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method,phone_number) values(2,2,'requested',3.1250001,'mobile_topup','0000000000'); insert into public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd) values(2,1,3.1250001);",
    "insert into public.withdrawal_payouts(withdrawal_request_id,payout_method,accounting_amount_usd,actual_payout_currency,actual_payout_amount,processed_by_admin_telegram_user_id,paid_at) values(1,'usdt_wallet',5.1250003,'USD',5.1250003,'SYNTHETIC-ADMIN',now());",
    "insert into public.customer_notification_outbox(user_id,event_type,dedupe_key,payload) values(1,'withdrawal_rejected','withdrawal_rejected:1','{}');",
  ])('denies inconsistent rejection without partial release: %s', sql => {
    query(sql)
    expect(query(rejectCall()).output).toBe('conflict')
    expect(query('select status from public.withdrawal_requests where id=1;').output).toBe('requested')
    expect(query("select count(*) from public.cashback_items where state='available';").output).toBe(sql.includes("state='available'") ? '1' : '0')
  })
  it('serializes simultaneous rejection attempts across actors and keys', async () => {
    const results = await Promise.all([
      concurrentQuery(rejectCall('reject-key-concurrent1', 'finance-one')),
      concurrentQuery(rejectCall('reject-key-concurrent2', 'finance-two')),
    ])
    expect(results.sort()).toEqual(['conflict', 'withdrawal_rejected'])
    expect(query("select count(*) from public.cashback_items where state='available';").output).toBe('2')
    expect(query("select count(*) from public.customer_notification_outbox where dedupe_key='withdrawal_rejected:1';").output).toBe('1')
  })
  it('serializes start-processing versus rejection using the shared decision lock', async () => {
    const results = await Promise.all([
      concurrentQuery(call('start-race-key-00001', 'operations-race')),
      concurrentQuery(rejectCall('reject-race-key-0001', 'finance-race')),
    ])
    expect(results.filter(value => value === 'processing_started' || value === 'withdrawal_rejected')).toHaveLength(1)
    expect(results).toContain('conflict')
    const status = query('select status from public.withdrawal_requests where id=1;').output
    const available = query("select count(*) from public.cashback_items where state='available';").output
    const notifications = query("select count(*) from public.customer_notification_outbox where dedupe_key='withdrawal_rejected:1';").output
    expect([available, notifications]).toEqual(status === 'processing' ? ['0', '0'] : ['2', '1'])
  })
  it.each([
    ["alter table public.cashback_items add constraint simulated_cashback_release_failure check(state <> 'available');", 'alter table public.cashback_items drop constraint simulated_cashback_release_failure;'],
    ["alter table public.withdrawal_requests add constraint simulated_request_rejection_failure check(status <> 'rejected');", 'alter table public.withdrawal_requests drop constraint simulated_request_rejection_failure;'],
    ["alter table admin_actions_api.admin_action_audit add constraint simulated_rejection_audit_failure check(action_type <> 'withdrawal.reject');", 'alter table admin_actions_api.admin_action_audit drop constraint simulated_rejection_audit_failure;'],
    ["alter table public.customer_notification_outbox add constraint simulated_rejection_outbox_failure check(event_type <> 'withdrawal_rejected');", 'alter table public.customer_notification_outbox drop constraint simulated_rejection_outbox_failure;'],
  ])('rolls back every rejection side effect when an atomic step fails', (setup, cleanup) => {
    query(setup)
    try {
      expect(query(rejectCall(), true).status).not.toBe(0)
      expect(query('select status from public.withdrawal_requests where id=1;').output).toBe('requested')
      expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
      expect(query('select count(*) from public.customer_notification_outbox;').output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='withdrawal.reject';").output).toBe('0')
    } finally { query(cleanup) }
  })
  it('keeps direct DML denied while only the approved function may reject', () => {
    for (const sql of [
      "update public.withdrawal_requests set status='rejected' where false;",
      "update public.cashback_items set state='available' where false;",
      "insert into public.customer_notification_outbox(user_id,event_type,dedupe_key,payload) values(1,'x','x','{}');",
    ]) expect(query('set role admin_actions;' + sql, true).status).not.toBe(0)
    expect(query("select has_function_privilege('public','admin_actions_api.reject_withdrawal(integer,text,text,text,text,text,text)','EXECUTE');").output).toBe('f')
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.reject_withdrawal(integer,text,text,text,text,text,text)','EXECUTE');").output).toBe('t')
    expect(query("set role admin_readonly; update public.cashback_items set state='available' where false;", true).status).not.toBe(0)
  })
  it('reveals a valid processing USDT destination only after an atomic safe audit', () => {
    makeSplitProcessingFixture()
    const before = query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output
      + query("select md5(string_agg(row_to_json(a)::text,'|' order by id)) from public.withdrawal_payout_allocations a;").output
      + query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output
    expect(query(revealCall()).output).toBe('revealed')
    const after = query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output
      + query("select md5(string_agg(row_to_json(a)::text,'|' order by id)) from public.withdrawal_payout_allocations a;").output
      + query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output
    expect(after).toBe(before)
    expect(query("select count(*) from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('0')
    const audit = query("select before_state || '|' || after_state from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.destination_reveal';").output
    expect(audit).toContain('destination_viewed=true')
    expect(audit).not.toContain('SYNTHETIC-NOT-A-WALLET')
    expect(audit).not.toContain('TRC20')
  })
  it('returns only the supported mobile destination shape', () => {
    makeSplitProcessingFixture('mobile_topup')
    const output = query("set role admin_actions; select destination_type || '|' || destination_data::text from admin_actions_api.reveal_withdrawal_allocation_destination(1,1,'access-subject-123','finance@example.invalid','finance','mobile-reveal-correlation','Preparing synthetic mobile top-up');").output
    expect(output).toContain('mobile_topup')
    expect(output).toContain('phoneNumber')
    expect(output).toContain('mobileOperator')
    expect(output).not.toContain('walletAddress')
  })
  it.each([
    "update public.withdrawal_requests set status='requested';",
    "update public.withdrawal_payout_allocations set state='failed';",
    "update public.cashback_items set state='available' where id=1;",
    "update public.withdrawal_payout_allocations set destination_data='{}'::jsonb;",
  ])('denies ineligible or inconsistent reveal without returning sensitive data: %s', change => {
    makeSplitProcessingFixture()
    query(change)
    expect(query(revealCall()).output).toBe('conflict')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where outcome='completed';").output).toBe('0')
  })
  it('enforces USDT nominal 1:1 evidence, one payout per allocation, and immutability', () => {
    makeSplitProcessingFixture()
    const base = "insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,evidence_type,external_reference,actor_type,actor_reference,actor_email_safe,request_id,idempotency_reference,paid_at) values "
    expect(query(base + "(1,5.1250003,5.00,'USDT','crypto_transaction','SYNTHETIC-TX-BAD','cloudflare_access','access-subject-123','finance@example.invalid','bad-reference','evidence-key-00000001',now());", true).status).not.toBe(0)
    query(base + "(1,5.1250003,5.1250003,'USDT','crypto_transaction','SYNTHETIC-TX-OK','cloudflare_access','access-subject-123','finance@example.invalid','good-reference','evidence-key-00000002',now());")
    expect(query("select trim(trailing '.' from trim(trailing '0' from actual_payout_amount::text)) || '|' || actual_payout_currency from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('5.1250003|USDT')
    expect(query(base + "(1,5.1250003,5.1250003,'USDT','crypto_transaction','SYNTHETIC-TX-2','cloudflare_access','access-subject-456',null,'second-reference','evidence-key-00000003',now());", true).status).not.toBe(0)
    expect(query("update admin_actions_api.withdrawal_allocation_payouts set actual_payout_amount=1;", true).status).not.toBe(0)
    expect(query("delete from admin_actions_api.withdrawal_allocation_payouts;", true).status).not.toBe(0)
  })
  it('enforces exact PostgreSQL DZD rounding with zero tolerance', () => {
    makeSplitProcessingFixture('mobile_topup')
    const prefix = "insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,exchange_rate,exchange_rate_source,exchange_rate_quoted_at,evidence_type,actor_type,actor_reference,request_id,idempotency_reference,paid_at) values "
    expect(query(prefix + "(1,5.1250003,1383.74,'DZD',270,'Synthetic quote',now(),'mobile_topup','cloudflare_access','access-subject-123','mobile-bad','mobile-evidence-key01',now());", true).status).not.toBe(0)
    query(prefix + "(1,5.1250003,1383.75,'DZD',270,'Synthetic quote',now(),'mobile_topup','cloudflare_access','access-subject-123','mobile-good','mobile-evidence-key02',now());")
    expect(query("select trim(trailing '.' from trim(trailing '0' from actual_payout_amount::text)) || '|' || trim(trailing '.' from trim(trailing '0' from exchange_rate::text)) from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('1383.75|270')
  })
  it('keeps action/read roles away from evidence DML and PUBLIC away from reveal execution', () => {
    makeSplitProcessingFixture()
    expect(query("set role admin_actions; insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,evidence_type,actor_type,actor_reference,request_id,idempotency_reference,paid_at) values(1,5.1250003,5.1250003,'USDT','crypto_transaction','cloudflare_access','access-subject-123','request-safe','evidence-key-00000001',now());", true).status).not.toBe(0)
    expect(query("set role admin_readonly; select count(*) from admin_actions_api.withdrawal_allocation_payouts;", true).status).not.toBe(0)
    expect(query("set role admin_readonly; select count(*) from admin_actions_api.withdrawal_allocation_payout_safe;").output).toBe('0')
    expect(query("select has_function_privilege('public','admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)','EXECUTE');").output).toBe('f')
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)','EXECUTE');").output).toBe('t')
  })
  it('leaves the legacy parent payout schema and uniqueness intact', () => {
    expect(query("select count(*) from information_schema.columns where table_schema='public' and table_name='withdrawal_payouts' and column_name='processed_by_admin_telegram_user_id';").output).toBe('1')
    expect(query("select count(*) from pg_constraint where conrelid='public.withdrawal_payouts'::regclass and contype='u';").output).toBe('1')
  })
  it('atomically records exact USDT evidence and changes only the allocation to paid', async () => {
    makeSplitProcessingFixture()
    const parentBefore = query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output
    const cashbackBefore = query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output
    expect(query(markUsdtPaidCall()).output).toBe('paid_recorded')
    expect(query("select state || '|' || (paid_at is not null)::text from public.withdrawal_payout_allocations where id=1;").output).toBe('paid|true')
    expect(query("select trim(trailing '.' from trim(trailing '0' from actual_payout_amount::text)) || '|' || actual_payout_currency || '|' || evidence_type || '|' || actor_type from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('5.1250003|USDT|crypto_transaction|cloudflare_access')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output).toBe(parentBefore)
    expect(query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output).toBe(cashbackBefore)
    expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
    expect(query('select count(*) from public.withdrawal_payouts;').output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_paid_usdt' and outcome='completed';").output).toBe('1')
    expect(query("select status from admin_actions_api.admin_action_idempotency where action_type='withdrawal.allocation.mark_paid_usdt';").output).toBe('completed')
    const audit = query("select before_state || '|' || after_state from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_paid_usdt';").output
    expect(audit).toContain('allocation_state=processing')
    expect(audit).toContain('allocation_state=paid')
    expect(audit).toContain('reference_suffix=aaaaaa')
    expect(audit).not.toContain('SYNTHETIC-NOT-A-WALLET')
    const detail = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(detail?.status).toBe('processing')
    expect(detail?.allocations[0]).toMatchObject({ state: 'paid', markPaidUsdtEligible: false })
    expect(detail?.allocations[0].payoutEvidence).toMatchObject({ actualPayoutAmount: '5.125000300000', actualPayoutCurrency: 'USDT' })
  })
  it('enforces the exact 2.27 USD to 2.27 USDT nominal rule with PostgreSQL numeric', () => {
    makeSplitProcessingFixture()
    query("begin; update public.cashback_items set cashback_amount=case id when 1 then 1.27 else 1 end; update public.withdrawal_request_items set cashback_amount_usd=case cashback_item_id when 1 then 1.27 else 1 end; update public.withdrawal_requests set requested_amount_usd=2.27; update public.withdrawal_payout_allocations set amount_usd=2.27; commit;")
    expect(query(markUsdtPaidCall('usdt-paid-key-mismatch1', 'finance-actor', '2.27', '2.26')).output).toBe('conflict')
    expect(query(markUsdtPaidCall('usdt-paid-key-mismatch2', 'finance-actor', '2.27', '2.28')).output).toBe('conflict')
    expect(query(markUsdtPaidCall('usdt-paid-key-valid001', 'finance-actor', '2.27', '2.27')).output).toBe('paid_recorded')
    expect(query("select actual_payout_amount::text from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('2.270000000000')
  })
  it.each(['pending','paid','failed','cancelled'])('denies USDT payout recording from %s', state => {
    makeSplitProcessingFixture()
    query(`update public.withdrawal_payout_allocations set state='${state}', paid_at=${state === 'paid' ? 'now()' : 'null'}, failed_at=${state === 'failed' ? 'now()' : 'null'}, cancelled_at=${state === 'cancelled' ? 'now()' : 'null'};`)
    expect(query(markUsdtPaidCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
  })
  it.each([
    "update public.withdrawal_requests set status='requested';",
    "update public.withdrawal_payout_allocations set method_code_snapshot='different_usdt';",
    "update public.cashback_items set state='available' where id=1;",
    "update public.withdrawal_payout_allocations set destination_data='{}'::jsonb;",
    "insert into public.withdrawal_payouts(withdrawal_request_id,payout_method,accounting_amount_usd,actual_payout_currency,actual_payout_amount,processed_by_admin_telegram_user_id,paid_at) values(1,'usdt_wallet',5.1250003,'USDT',5.1250003,'SYNTHETIC-ADMIN',now());",
  ])('denies inconsistent USDT payout without partial mutation: %s', change => {
    makeSplitProcessingFixture()
    query(change)
    expect(query(markUsdtPaidCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
    expect(query("select count(*) from public.withdrawal_payout_allocations where state='paid';").output).toBe('0')
  })
  it('denies non-USDT allocations and network-invalid transaction references', () => {
    makeSplitProcessingFixture('mobile_topup')
    expect(query(markUsdtPaidCall()).output).toBe('conflict')
    query(fixture)
    makeSplitProcessingFixture()
    expect(query(markUsdtPaidCall('usdt-paid-key-badref01', 'finance-actor', '5.1250003', '5.1250003', 'not-a-trc20-hash')).output).toBe('conflict')
  })
  it('makes replays and concurrent administrators unable to create a second payout', async () => {
    makeSplitProcessingFixture()
    expect(query(markUsdtPaidCall()).output).toBe('paid_recorded')
    expect(query(markUsdtPaidCall()).output).toBe('duplicate')
    expect(query(markUsdtPaidCall('usdt-paid-key-other001', 'other-finance')).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('1')
    query(fixture)
    makeSplitProcessingFixture()
    const results = await Promise.all([
      concurrentQuery(markUsdtPaidCall('usdt-paid-key-race0001', 'finance-one')),
      concurrentQuery(markUsdtPaidCall('usdt-paid-key-race0002', 'finance-two')),
    ])
    expect(results.sort()).toEqual(['conflict', 'paid_recorded'])
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('1')
  })
  it.each([
    ["alter table admin_actions_api.withdrawal_allocation_payouts add constraint simulated_evidence_failure check(actual_payout_currency <> 'USDT');", 'alter table admin_actions_api.withdrawal_allocation_payouts drop constraint simulated_evidence_failure;'],
    ["alter table public.withdrawal_payout_allocations add constraint simulated_paid_state_failure check(state <> 'paid');", 'alter table public.withdrawal_payout_allocations drop constraint simulated_paid_state_failure;'],
    ["alter table admin_actions_api.admin_action_audit add constraint simulated_paid_audit_failure check(action_type <> 'withdrawal.allocation.mark_paid_usdt');", 'alter table admin_actions_api.admin_action_audit drop constraint simulated_paid_audit_failure;'],
    ["alter table admin_actions_api.admin_action_idempotency add constraint simulated_paid_finalize_failure check(status <> 'completed');", 'alter table admin_actions_api.admin_action_idempotency drop constraint simulated_paid_finalize_failure;'],
  ])('rolls back every payout-recording side effect when an atomic step fails', (setup, cleanup) => {
    makeSplitProcessingFixture()
    query(setup)
    try {
      expect(query(markUsdtPaidCall(), true).status).not.toBe(0)
      expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('processing')
      expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_paid_usdt';").output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='withdrawal.allocation.mark_paid_usdt';").output).toBe('0')
    } finally { query(cleanup) }
  })
  it('keeps direct payout DML denied and grants only the hardened function', () => {
    makeSplitProcessingFixture()
    expect(query("set role admin_actions; update public.withdrawal_payout_allocations set state='paid' where false;", true).status).not.toBe(0)
    expect(query("set role admin_actions; insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,evidence_type,actor_type,actor_reference,request_id,idempotency_reference,paid_at) values(1,5.1250003,5.1250003,'USDT','crypto_transaction','cloudflare_access','access-subject-123','request-safe','evidence-key-00000001',now());", true).status).not.toBe(0)
    expect(query("set role admin_readonly; update public.withdrawal_payout_allocations set state='paid' where false;", true).status).not.toBe(0)
    expect(query("select has_function_privilege('public','admin_actions_api.mark_usdt_allocation_paid(integer,integer,text,text,text,text,text,text,text,text,text)','EXECUTE');").output).toBe('f')
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.mark_usdt_allocation_paid(integer,integer,text,text,text,text,text,text,text,text,text)','EXECUTE');").output).toBe('t')
  })
  it.each(['USD','DZD'] as const)('records manual %s evidence without changing canonical USD reservation', currency => {
    makeManualProcessingFixture(currency)
    const cashbackBefore = query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output
    expect(query(markManualPaidCall(currency)).output).toBe('paid_recorded')
    expect(query(markManualPaidCall(currency)).output).toBe('duplicate')
    expect(query(markManualPaidCall(currency, 'manual-paid-key-other01')).output).toBe('conflict')
    expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('paid')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output).toBe(cashbackBefore)
    expect(query("select evidence_type || '|' || actual_payout_currency || '|' || trim(trailing '.' from trim(trailing '0' from actual_payout_amount::text)) from admin_actions_api.withdrawal_allocation_payouts;").output)
      .toBe(`manual_payout|${currency}|${currency === 'DZD' ? '1383.75' : '5.1250003'}`)
    expect(query("select (destination_schema_snapshot->>'version') || '|' || destination_schema_revision_snapshot || '|' || (destination_data->>'accountNumber') from public.withdrawal_payout_allocations where id=1;").output)
      .toBe('2|1|001234')
    expect(query("select has_function_privilege('public','admin_actions_api.mark_manual_allocation_paid(integer,integer,text,text,text,text,text,text,text,text,text,text,text,timestamp with time zone,text,boolean)','EXECUTE');").output).toBe('f')
  })
  it('rejects missing manual FX evidence and malformed destination without partial payout', () => {
    makeManualProcessingFixture('DZD')
    expect(query(markManualPaidCall('DZD').replace("'270','Synthetic operator quote',clock_timestamp()", 'null,null,null'), true).status).not.toBe(0)
    expect(query("select count(*) from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('0')
    expect(query("update public.withdrawal_payout_allocations set destination_data='{}'::jsonb where id=1;", true).status).not.toBe(0)
  })
  it('keeps manual destination snapshots meaningful after method presentation changes', () => {
    makeManualProcessingFixture('USD')
    expect(query("update public.withdrawal_payment_methods set customer_presentation=null,enabled=false where code='manual_fixture';").status).toBe(0)
    expect(query("select customer_presentation_revision from public.withdrawal_payment_methods where code='manual_fixture';").output).toBe('2')
    expect(query("select destination_schema_revision_snapshot from public.withdrawal_payout_allocations where id=1;").output).toBe('1')
    expect(query("select destination_schema_snapshot->'fields'->0->'label'->>'en' from public.withdrawal_payout_allocations where id=1;").output).toBe('Name')
    expect(query(markManualPaidCall('USD')).output).toBe('paid_recorded')
  })
  it('reveals manual destination only through the audited Admin action role', () => {
    makeManualProcessingFixture('DZD')
    const reveal = "select result_code || '|' || destination_type || '|' || (destination_data->'fields'->0->>'label') from admin_actions_api.reveal_withdrawal_allocation_destination_v2(1,1,'finance-actor','finance@example.invalid','finance','manual-reveal-request','External payout preparation');"
    expect(query(`set role admin_actions; ${reveal}`).output).toBe('revealed|manual_payout|Name')
    expect(query(`set role admin_readonly; ${reveal}`, true).status).not.toBe(0)
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.destination_reveal' and outcome='completed' and after_state='destination_viewed=true';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where after_state like '%001234%';").output).toBe('0')
  })
  it('keeps manual failed allocation retry inside existing audited lifecycle', () => {
    makeManualProcessingFixture('USD')
    expect(query(markFailedCall('manual-fail-key-000001')).output).toBe('failed_recorded')
    expect(query("set role admin_actions; select result_code from admin_actions_api.retry_failed_allocation(1,1,'finance-actor','finance@example.invalid','finance','manual-retry-request','manual-retry-key-000001','Confirmed unpaid, retry the manual transfer',true);").output).toBe('retry_recorded')
    expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('processing')
  })
  it('finalizes a paid manual allocation through the existing USD withdrawal lifecycle', () => {
    makeManualProcessingFixture('DZD')
    expect(query(markManualPaidCall('DZD')).output).toBe('paid_recorded')
    expect(query("set role admin_actions; select result_code from admin_actions_api.finalize_withdrawal_paid(1,'finance-finalizer','finance@example.invalid','finance','manual-finalize-request','manual-finalize-key-000001','All effective external payouts were delivered',true);").output).toBe('finalized')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('paid')
    expect(query("select count(*) from public.cashback_items where state='paid';").output).toBe('2')
    expect(query("select allocated_usd_snapshot::text || '|' || actual_payout_currency from admin_actions_api.withdrawal_allocation_payouts where allocation_id=1;").output).toBe('5.125000300000|DZD')
  })
  it('atomically records exact mobile evidence and changes only the allocation to paid', async () => {
    makeSplitProcessingFixture('mobile_topup')
    const parentBefore = query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output
    const cashbackBefore = query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output
    expect(query(markMobilePaidCall()).output).toBe('paid_recorded')
    expect(query("select state || '|' || (paid_at is not null)::text from public.withdrawal_payout_allocations where id=1;").output).toBe('paid|true')
    expect(query("select trim(trailing '.' from trim(trailing '0' from actual_payout_amount::text)) || '|' || actual_payout_currency || '|' || evidence_type || '|' || trim(trailing '.' from trim(trailing '0' from exchange_rate::text)) from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('1383.75|DZD|mobile_topup|270')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output).toBe(parentBefore)
    expect(query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output).toBe(cashbackBefore)
    expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
    expect(query('select count(*) from public.withdrawal_payouts;').output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_paid_mobile' and outcome='completed';").output).toBe('1')
    expect(query("select status from admin_actions_api.admin_action_idempotency where action_type='withdrawal.allocation.mark_paid_mobile';").output).toBe('completed')
    const audit = query("select before_state || '|' || after_state from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_paid_mobile';").output
    expect(audit).toContain('allocation_state=processing')
    expect(audit).toContain('actual_dzd=1383.75')
    expect(audit).toContain('reference_suffix=CE-001')
    expect(audit).not.toContain('0000000000')
    expect(audit).not.toContain('Synthetic Operator')
    const detail = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(detail?.status).toBe('processing')
    expect(detail?.allocations[0]).toMatchObject({ state: 'paid', markPaidMobileEligible: false })
    expect(detail?.allocations[0].payoutEvidence).toMatchObject({
      actualPayoutAmount: '1383.750000000000', actualPayoutCurrency: 'DZD',
      exchangeRate: '270', exchangeRateSource: 'Synthetic operator quote',
    })
  })
  it('enforces exact PostgreSQL DZD calculation with zero tolerance and optional references', () => {
    makeSplitProcessingFixture('mobile_topup')
    expect(query(markMobilePaidCall('mobile-paid-key-low0001', 'finance-actor', '5.1250003', '270', '1383.74')).output).toBe('conflict')
    expect(query(markMobilePaidCall('mobile-paid-key-high001', 'finance-actor', '5.1250003', '270', '1383.76')).output).toBe('conflict')
    expect(query(markMobilePaidCall('mobile-paid-key-valid01', 'finance-actor', '5.1250003', '270', '1383.75', null)).output).toBe('paid_recorded')
    expect(query("select actual_payout_amount::text || '|' || (external_reference is null)::text from admin_actions_api.withdrawal_allocation_payouts;").output).toBe('1383.750000000000|true')
  })
  it.each(['pending','paid','failed','cancelled'])('denies mobile payout recording from %s', state => {
    makeSplitProcessingFixture('mobile_topup')
    query(`update public.withdrawal_payout_allocations set state='${state}', paid_at=${state === 'paid' ? 'now()' : 'null'}, failed_at=${state === 'failed' ? 'now()' : 'null'}, cancelled_at=${state === 'cancelled' ? 'now()' : 'null'};`)
    expect(query(markMobilePaidCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
  })
  it.each([
    "update public.withdrawal_requests set status='requested';",
    "update public.withdrawal_payout_allocations set method_code_snapshot='usdt_wallet';",
    "update public.withdrawal_payout_allocations set payout_currency_snapshot='USDT';",
    "update public.cashback_items set state='available' where id=1;",
    "update public.withdrawal_payout_allocations set destination_data='{}'::jsonb;",
    "insert into public.withdrawal_payouts(withdrawal_request_id,payout_method,accounting_amount_usd,actual_payout_currency,actual_payout_amount,processed_by_admin_telegram_user_id,paid_at) values(1,'mobile_topup',5.1250003,'DZD',1383.75,'SYNTHETIC-ADMIN',now());",
  ])('denies inconsistent mobile payout without partial mutation: %s', change => {
    makeSplitProcessingFixture('mobile_topup')
    query(change)
    expect(query(markMobilePaidCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
    expect(query("select count(*) from public.withdrawal_payout_allocations where state='paid';").output).toBe('0')
  })
  it('denies USDT allocations, unsafe evidence, and unconfirmed direct calls', () => {
    makeSplitProcessingFixture()
    expect(query(markMobilePaidCall()).output).toBe('conflict')
    query(fixture)
    makeSplitProcessingFixture('mobile_topup')
    expect(query(markMobilePaidCall().replace("'Synthetic operator quote'", "'X'") , true).status).not.toBe(0)
    expect(query(markMobilePaidCall().replace(',true);', ',false);'), true).status).not.toBe(0)
  })
  it('makes mobile replays and concurrent administrators unable to create a second payout', async () => {
    makeSplitProcessingFixture('mobile_topup')
    expect(query(markMobilePaidCall()).output).toBe('paid_recorded')
    expect(query(markMobilePaidCall()).output).toBe('duplicate')
    expect(query(markMobilePaidCall('mobile-paid-key-other01', 'other-finance')).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('1')
    query(fixture)
    makeSplitProcessingFixture('mobile_topup')
    const results = await Promise.all([
      concurrentQuery(markMobilePaidCall('mobile-paid-key-race001', 'finance-one')),
      concurrentQuery(markMobilePaidCall('mobile-paid-key-race002', 'finance-two')),
    ])
    expect(results.sort()).toEqual(['conflict', 'paid_recorded'])
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('1')
  })
  it.each([
    ["alter table admin_actions_api.withdrawal_allocation_payouts add constraint simulated_mobile_evidence_failure check(actual_payout_currency <> 'DZD');", 'alter table admin_actions_api.withdrawal_allocation_payouts drop constraint simulated_mobile_evidence_failure;'],
    ["alter table public.withdrawal_payout_allocations add constraint simulated_mobile_paid_state_failure check(state <> 'paid');", 'alter table public.withdrawal_payout_allocations drop constraint simulated_mobile_paid_state_failure;'],
    ["alter table admin_actions_api.admin_action_audit add constraint simulated_mobile_paid_audit_failure check(action_type <> 'withdrawal.allocation.mark_paid_mobile');", 'alter table admin_actions_api.admin_action_audit drop constraint simulated_mobile_paid_audit_failure;'],
    ["alter table admin_actions_api.admin_action_idempotency add constraint simulated_mobile_paid_finalize_failure check(status <> 'completed');", 'alter table admin_actions_api.admin_action_idempotency drop constraint simulated_mobile_paid_finalize_failure;'],
  ])('rolls back every mobile payout-recording side effect when an atomic step fails', (setup, cleanup) => {
    makeSplitProcessingFixture('mobile_topup')
    query(setup)
    try {
      expect(query(markMobilePaidCall(), true).status).not.toBe(0)
      expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('processing')
      expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_paid_mobile';").output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='withdrawal.allocation.mark_paid_mobile';").output).toBe('0')
    } finally { query(cleanup) }
  })
  it('keeps mobile payout DML denied and grants only the hardened function', () => {
    makeSplitProcessingFixture('mobile_topup')
    expect(query("set role admin_actions; update public.withdrawal_payout_allocations set state='paid' where false;", true).status).not.toBe(0)
    expect(query("set role admin_actions; insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,exchange_rate,exchange_rate_source,exchange_rate_quoted_at,evidence_type,actor_type,actor_reference,request_id,idempotency_reference,paid_at) values(1,5.1250003,1383.75,'DZD',270,'Synthetic quote',now(),'mobile_topup','cloudflare_access','access-subject-123','request-safe','evidence-key-00000001',now());", true).status).not.toBe(0)
    expect(query("set role admin_readonly; update public.withdrawal_payout_allocations set state='paid' where false;", true).status).not.toBe(0)
    const signature = 'admin_actions_api.mark_mobile_allocation_paid(integer,integer,text,text,text,text,text,text,text,text,text,timestamp with time zone,text,text,boolean)'
    expect(query(`select has_function_privilege('public','${signature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('admin_actions','${signature}','EXECUTE');`).output).toBe('t')
  })
  it.each(['usdt_wallet', 'mobile_topup'] as const)('atomically records a confirmed-unpaid %s failure without moving parent money', async type => {
    makeSplitProcessingFixture(type)
    const parentBefore = query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output
    const cashbackBefore = query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output
    expect(query(markFailedCall()).output).toBe('failed_recorded')
    expect(query("select state || '|' || (failed_at is not null)::text from public.withdrawal_payout_allocations where id=1;").output).toBe('failed|true')
    expect(query("select failure_category || '|' || reason || '|' || actor_type from admin_actions_api.withdrawal_allocation_failure_events;").output)
      .toBe('provider_rejected|Provider confirmed that no value was delivered|cloudflare_access')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('0')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select md5(row_to_json(w)::text) from public.withdrawal_requests w where id=1;").output).toBe(parentBefore)
    expect(query("select md5(string_agg(row_to_json(i)::text,'|' order by id)) from public.cashback_items i;").output).toBe(cashbackBefore)
    expect(query("select count(*) from public.cashback_items where state='reserved_for_withdrawal';").output).toBe('2')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_failed' and outcome='completed';").output).toBe('1')
    expect(query("select status from admin_actions_api.admin_action_idempotency where action_type='withdrawal.allocation.mark_failed';").output).toBe('completed')
    const detail = await getWithdrawalDetail(1, { DATABASE_URL: 'never-used' })
    expect(detail?.status).toBe('processing')
    expect(detail?.allocations[0]).toMatchObject({
      state: 'failed', markFailedEligible: false,
      failureRecord: { category: 'provider_rejected', reason: 'Provider confirmed that no value was delivered' },
    })
    expect(JSON.stringify(detail)).not.toMatch(/SYNTHETIC-NOT-A-WALLET|0000000000/)
  })
  it('creates replacement-required history atomically and rolls the request back if enqueue fails',()=>{
    makeSplitProcessingFixture('usdt_wallet')
    expect(query(markFailedCall()).output).toBe('failed_recorded')
    const request=`set role admin_actions; select result_code from admin_actions_api.request_allocation_replacement(1,1,'finance-actor','finance@example.invalid','finance','replacement-request','replacement-key-000001','Customer must choose a new payout destination',true);`
    query("alter table public.customer_notification_outbox add constraint test_replacement_notification_failure check(event_type <> 'payout_destination_replacement_required');")
    expect(query(request,true).status).not.toBe(0)
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_replacement_requests;').output).toBe('0')
    query('alter table public.customer_notification_outbox drop constraint test_replacement_notification_failure;')
    expect(query(request).output).toBe('replacement_requested')
    expect(query("select count(*) from public.customer_notification_outbox where event_type='payout_destination_replacement_required' and status in ('pending','not_applicable');").output).toBe('1')
  })
  it.each(['pending','paid','failed','cancelled'])('denies confirmed-unpaid transition from %s', state => {
    makeSplitProcessingFixture()
    query(`update public.withdrawal_payout_allocations set state='${state}', paid_at=${state === 'paid' ? 'now()' : 'null'}, failed_at=${state === 'failed' ? 'now()' : 'null'}, cancelled_at=${state === 'cancelled' ? 'now()' : 'null'};`)
    expect(query(markFailedCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('0')
  })
  it.each([
    'unknown', 'uncertain', 'timeout', 'pending', 'maybe_paid', 'custom_category', '',
  ])('rejects non-confirmed-unpaid failure category %s', category => {
    makeSplitProcessingFixture()
    expect(query(markFailedCall('failed-key-category01', 'finance-actor', category), true).status).not.toBe(0)
    expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('processing')
  })
  it('requires the explicit no-value-delivered attestation', () => {
    makeSplitProcessingFixture()
    expect(query(markFailedCall('failed-key-attest0001', 'finance-actor', 'provider_rejected', false), true).status).not.toBe(0)
    expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('processing')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('0')
  })
  it.each([
    "update public.withdrawal_requests set status='requested';",
    "update public.cashback_items set state='available' where id=1;",
    "update public.withdrawal_payout_allocations set destination_data='{}'::jsonb;",
    "update public.cashback_claims set user_id=2 where id=1;",
    "insert into public.withdrawal_payouts(withdrawal_request_id,payout_method,accounting_amount_usd,actual_payout_currency,actual_payout_amount,processed_by_admin_telegram_user_id,paid_at) values(1,'usdt_wallet',5.1250003,'USDT',5.1250003,'SYNTHETIC-ADMIN',now());",
  ])('denies inconsistent allocation failure without partial state: %s', change => {
    makeSplitProcessingFixture()
    query(change)
    expect(query(markFailedCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('0')
    expect(query("select count(*) from public.withdrawal_payout_allocations where state='failed';").output).toBe('0')
  })
  it('denies failure whenever payout evidence exists', () => {
    makeSplitProcessingFixture()
    expect(query(markUsdtPaidCall()).output).toBe('paid_recorded')
    query("update public.withdrawal_payout_allocations set state='processing', paid_at=null;")
    expect(query(markFailedCall()).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('0')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output).toBe('1')
  })
  it('makes replays and simultaneous failure decisions produce one immutable event', async () => {
    makeSplitProcessingFixture()
    expect(query(markFailedCall()).output).toBe('failed_recorded')
    expect(query(markFailedCall()).output).toBe('duplicate')
    expect(query(markFailedCall('failed-key-other00001', 'other-finance')).output).toBe('conflict')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('1')
    query(fixture)
    makeSplitProcessingFixture()
    const results = await Promise.all([
      concurrentQuery(markFailedCall('failed-key-race000001', 'finance-one')),
      concurrentQuery(markFailedCall('failed-key-race000002', 'finance-two')),
    ])
    expect(results.sort()).toEqual(['conflict', 'failed_recorded'])
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('1')
  })
  it.each(['usdt_wallet', 'mobile_topup'] as const)('serializes Paid-vs-Failed for %s with no mixed state', async type => {
    makeSplitProcessingFixture(type)
    const paid = type === 'usdt_wallet'
      ? markUsdtPaidCall('paid-vs-failed-usdt01', 'finance-paid')
      : markMobilePaidCall('paid-vs-failed-mobile1', 'finance-paid')
    const results = await Promise.all([
      concurrentQuery(paid),
      concurrentQuery(markFailedCall('failed-vs-paid-key001', 'finance-failed')),
    ])
    expect(results).toContain('conflict')
    expect(results.some(value => value === 'paid_recorded' || value === 'failed_recorded')).toBe(true)
    const state = query("select state from public.withdrawal_payout_allocations where id=1;").output
    const payouts = query('select count(*) from admin_actions_api.withdrawal_allocation_payouts;').output
    const failures = query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output
    expect(state === 'paid' ? `${payouts}|${failures}` : `${payouts}|${failures}`).toBe(state === 'paid' ? '1|0' : '0|1')
  })
  it.each([
    ["alter table admin_actions_api.withdrawal_allocation_failure_events add constraint simulated_failure_event_failure check(failure_category <> 'provider_rejected');", 'alter table admin_actions_api.withdrawal_allocation_failure_events drop constraint simulated_failure_event_failure;'],
    ["alter table public.withdrawal_payout_allocations add constraint simulated_failed_state_failure check(state <> 'failed');", 'alter table public.withdrawal_payout_allocations drop constraint simulated_failed_state_failure;'],
    ["alter table admin_actions_api.admin_action_audit add constraint simulated_failed_audit_failure check(action_type <> 'withdrawal.allocation.mark_failed');", 'alter table admin_actions_api.admin_action_audit drop constraint simulated_failed_audit_failure;'],
    ["alter table admin_actions_api.admin_action_idempotency add constraint simulated_failed_finalize_failure check(status <> 'completed');", 'alter table admin_actions_api.admin_action_idempotency drop constraint simulated_failed_finalize_failure;'],
  ])('rolls back every failure-recording side effect when an atomic step fails', (setup, cleanup) => {
    makeSplitProcessingFixture()
    query(setup)
    try {
      expect(query(markFailedCall(), true).status).not.toBe(0)
      expect(query("select state from public.withdrawal_payout_allocations where id=1;").output).toBe('processing')
      expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.allocation.mark_failed';").output).toBe('0')
      expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='withdrawal.allocation.mark_failed';").output).toBe('0')
    } finally { query(cleanup) }
  })
  it('keeps failure history immutable and app roles isolated behind the function', () => {
    makeSplitProcessingFixture()
    expect(query("set role admin_actions; update public.withdrawal_payout_allocations set state='failed' where false;", true).status).not.toBe(0)
    expect(query("set role admin_actions; insert into admin_actions_api.withdrawal_allocation_failure_events(allocation_id,failure_category,reason,actor_type,actor_reference,request_id,idempotency_reference) values(1,'provider_rejected','Synthetic reason','cloudflare_access','access-subject-123','request-safe','failure-key-00000001');", true).status).not.toBe(0)
    expect(query("set role admin_readonly; update admin_actions_api.withdrawal_allocation_failure_safe set reason='changed' where false;", true).status).not.toBe(0)
    expect(query(markFailedCall()).output).toBe('failed_recorded')
    expect(query("update admin_actions_api.withdrawal_allocation_failure_events set reason='changed';", true).status).not.toBe(0)
    expect(query("delete from admin_actions_api.withdrawal_allocation_failure_events;", true).status).not.toBe(0)
    const signature = 'admin_actions_api.mark_allocation_failed(integer,integer,text,text,text,text,text,text,text,boolean)'
    expect(query(`select has_function_privilege('public','${signature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('admin_actions','${signature}','EXECUTE');`).output).toBe('t')
  })
  const finalizeCall = (key = 'finalize-key-000001', actor = 'finance-finalizer') =>
    `set role admin_actions; select result_code from admin_actions_api.finalize_withdrawal_paid(1,'${actor}','finance@example.invalid','finance','finalize-correlation','${key}','All effective external payouts were delivered',true);`
  const makeFinalizationFixture = (withReplacement = false) => {
    query(`begin; delete from public.withdrawal_request_items; delete from admin_actions_api.withdrawal_allocation_payouts; delete from admin_actions_api.withdrawal_allocation_supersessions; truncate public.withdrawal_payout_allocations cascade; delete from public.withdrawal_requests; update public.cashback_items set state='available';
      update public.cashback_claims set user_id=1;
      delete from admin_actions_api.withdrawal_allocation_payouts; delete from admin_actions_api.withdrawal_allocation_supersessions;
      delete from admin_actions_api.withdrawal_allocation_replacement_requests; delete from public.customer_notification_outbox;
      delete from public.public_activity_outbox;
    truncate order_reconciliation_api.order_financial_reconciliation_reviews,
      order_reconciliation_api.order_financial_reconciliation_conflicts,
      admin_actions_api.order_resync_attempts,
      admin_actions_api.admin_action_audit,
      admin_actions_api.admin_action_idempotency;
      update public.cashback_items set state='reserved_for_withdrawal',cashback_amount=case when id=1 then 5.00 else 5.27 end;
      update public.affiliate_orders set order_status='Completed';
      insert into public.withdrawal_requests(id,user_id,status,allocation_model,requested_amount_usd,payout_method,processing_at,updated_at)
        values(1,1,'processing','legacy_single',10.27,'allocations',now(),now());
      insert into public.withdrawal_payout_allocations(id,withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,destination_data,amount_usd,state,processing_at,paid_at)
        values(1,1,(select id from public.withdrawal_payment_methods where code='usdt_wallet'),'usdt_wallet','USDT','USDT','usdt_wallet','{"walletAddress":"SYNTHETIC","walletNetwork":"TRC20"}',2.27,'processing',now(),null),
              (2,1,(select id from public.withdrawal_payment_methods where code='mobile_topup'),'mobile_topup','Mobile','DZD','mobile_topup','{"phoneNumber":"0000000000","mobileOperator":"Synthetic"}',8.00,'processing',now(),null)
        on conflict (id) do update set state=excluded.state,amount_usd=excluded.amount_usd,paid_at=excluded.paid_at;
      insert into public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd)
        select 1,id,case when id=1 then 5.00 else 5.27 end from public.cashback_items where id in (1,2)
        on conflict do nothing;
      insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,exchange_rate,exchange_rate_source,exchange_rate_quoted_at,evidence_type,external_reference,actor_type,actor_reference,request_id,idempotency_reference,paid_at)
        values(1,2.27,2.27,'USDT',null,null,null,'crypto_transaction','TX-SYNTHETIC-1','cloudflare_access','finance-finalizer','evidence-request-0001','evidence-idempotency-0001',now())
              ${withReplacement ? '' : ", (2,8.00,2160,'DZD',270,'Synthetic quote',now(),'mobile_topup',NULL,'cloudflare_access','finance-finalizer','evidence-request-0002','evidence-idempotency-0002',now())"}
        on conflict (allocation_id) do nothing;
      update public.withdrawal_payout_allocations set state='paid',paid_at=now() where id=1${withReplacement ? '' : ' or id=2'};
      update public.withdrawal_requests set allocation_model='split' where id=1;
      commit;`)
    if (withReplacement) query(`begin;
      update public.withdrawal_payout_allocations set state='failed',paid_at=null,failed_at=now() where id=2;
      insert into public.withdrawal_payout_allocations(id,withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,destination_data,amount_usd,state,processing_at,paid_at)
        values(3,1,(select id from public.withdrawal_payment_methods where code='usdt_wallet'),'usdt_wallet','USDT','USDT','usdt_wallet','{"walletAddress":"SYNTHETIC-2","walletNetwork":"TRC20"}',8.00,'processing',now(),null);
      insert into admin_actions_api.withdrawal_allocation_supersessions(original_allocation_id,replacement_allocation_id) values(2,3);
      insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,evidence_type,external_reference,actor_type,actor_reference,request_id,idempotency_reference,paid_at) values(3,8,8,'USDT','crypto_transaction','TX-SYNTHETIC-3','cloudflare_access','finance-finalizer','evidence-request-0003','evidence-idempotency-0003',now());
      update public.withdrawal_payout_allocations set state='paid',paid_at=now() where id=3;
      commit;`)
  }
  it('finalizes the exact base fixture atomically and replays safely', async () => {
    makeFinalizationFixture()
    expect(query(finalizeCall()).output).toBe('finalized')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('paid')
    expect(query("select count(*) from public.cashback_items where state='paid';").output).toBe('2')
    expect(query("select count(*) from public.customer_notification_outbox where dedupe_key='withdrawal_paid:1';").output).toBe('1')
    expect(query("select event_type || '|' || amount_usd::text from public.public_activity_outbox where source_reference='withdrawal:1';").output).toBe('withdrawal|10.270000')
    expect(query(finalizeCall()).output).toBe('duplicate')
    expect(query("select count(*) from public.public_activity_outbox where source_reference='withdrawal:1';").output).toBe('1')
    expect(query(finalizeCall('finalize-key-other01','other-finance')).output).toBe('conflict')
  })
  it('finalizes effective endpoints while excluding superseded failed history', () => {
    makeFinalizationFixture(true)
    expect(query(finalizeCall()).output).toBe('finalized')
    expect(query("select state from public.withdrawal_payout_allocations where id=2;").output).toBe('failed')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('paid')
  })
  it.each([
    ["update public.withdrawal_payout_allocations set amount_usd=7.99 where id=2;", 'unequal replacement amount'],
    ["update public.withdrawal_payout_allocations set state='processing' where id=2;", 'original allocation not failed'],
    ["set session_replication_role=replica; insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,evidence_type,external_reference,actor_type,actor_reference,request_id,idempotency_reference,paid_at) values(2,8,8,'USDT','crypto_transaction','TX-OLD-INVALID','cloudflare_access','finance-finalizer','old-payout-request','old-payout-key-0001',now()); set session_replication_role=origin;", 'original has payout evidence'],
  ])('0072 refuses %s before any paid transition (%s)', (mutation) => {
    makeFinalizationFixture(true)
    query(mutation)
    expect(query("select sum(amount_usd) from public.withdrawal_payout_allocations where withdrawal_request_id=1 and id in (1,3);").output).toBe('10.27')
    expect(query(finalizeCall()).output).toBe('conflict')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select count(*) from public.cashback_items where state='paid';").output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.finalize_paid' and outcome='completed';").output).toBe('0')
  })
  it('0072 refuses a cross-withdrawal replacement even when effective total and payout evidence are valid', () => {
    makeFinalizationFixture(true)
    query(`set session_replication_role=replica;
      insert into public.withdrawal_requests(id,user_id,status,allocation_model,requested_amount_usd,payout_method,updated_at)
        values(2,2,'requested','legacy_single',8,'allocations',now());
      update public.withdrawal_payout_allocations set withdrawal_request_id=2 where id=3;
      insert into public.withdrawal_payout_allocations(id,withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,destination_data,amount_usd,state,processing_at,paid_at)
        select 4,1,payment_method_id,method_code_snapshot,method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,destination_data,amount_usd,state,processing_at,paid_at from public.withdrawal_payout_allocations where id=3;
      insert into admin_actions_api.withdrawal_allocation_payouts(allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,evidence_type,external_reference,actor_type,actor_reference,request_id,idempotency_reference,paid_at)
        values(4,8,8,'USDT','crypto_transaction','TX-SYNTHETIC-4','cloudflare_access','finance-finalizer','evidence-request-0004','evidence-idempotency-0004',now());
      set session_replication_role=origin;`)
    expect(query("select sum(amount_usd) from public.withdrawal_payout_allocations where withdrawal_request_id=1 and id in (1,4);").output).toBe('10.27')
    expect(query(finalizeCall()).output).toBe('conflict')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select count(*) from public.cashback_items where state='paid';").output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='withdrawal.finalize_paid' and outcome='completed';").output).toBe('0')
  })
  it('omits withdrawal country unless every linked provider order has the same valid country', () => {
    makeFinalizationFixture()
    query("update public.affiliate_orders set ship_to_country=case when sub_order_id='SYNTHETIC-ITEM-1' then 'DZ' else null end;")
    expect(query(finalizeCall()).output).toBe('finalized')
    expect(query("select coalesce(country_code,'omitted') from public.public_activity_outbox where source_reference='withdrawal:1';").output).toBe('omitted')
  })
  it('blocks finalization while a customer replacement request is active', () => {
    makeFinalizationFixture()
    query("insert into admin_actions_api.withdrawal_allocation_replacement_requests(withdrawal_id,original_allocation_id,customer_id,exact_amount_usd,status,requested_by_actor_type,requested_by_actor_reference,finance_reason,expires_at,request_reference) values(1,1,1,2.27,'pending_customer','cloudflare_access','finance-finalizer','needs customer choice',now()+interval '1 hour','replacement-test-request-0001');")
    expect(query("select count(*) from admin_actions_api.withdrawal_allocation_replacement_requests where status='pending_customer';").output).toBe('1')
    expect(query(finalizeCall()).output).toBe('conflict')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
  })
  it('replaces an eligible failed allocation through the owner-scoped Web adapter exactly once', () => {
    const reference = makeEligibleWebReplacementFixture()
    const methodId = query("select id from public.withdrawal_payment_methods where code='usdt_wallet';").output
    expect(query("set role bot_replacement_actions; select web_reference::text||'|'||amount_usd::text from bot_actions_api.list_replacement_requests_for_customer_id(1); reset role;").output).toBe(`${reference}|5.1250003`)
    expect(query("set role bot_replacement_actions; select count(*) from bot_actions_api.list_replacement_requests_for_customer_id(2); reset role;").output).toBe('0')
    const replacementCall = `set role bot_replacement_actions; select coalesce((select result_code||'|'||resulting_state from bot_actions_api.confirm_allocation_replacement_for_customer_id(1,'${reference}'::uuid,${methodId},'{"walletAddress":"SYNTHETIC-REPLACEMENT-WALLET","walletNetwork":"TRC20"}'::jsonb,'web-replacement-key-0001')),'no_row'); reset role;`
    expect(query(replacementCall).output).toBe('created|processing')
    expect(query('select count(*) from public.withdrawal_payout_allocations;').output).toBe('2')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_supersessions;').output).toBe('1')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_failure_events;').output).toBe('1')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query(replacementCall).output).toBe('duplicate|processing')
    const requestId = query(`select id from admin_actions_api.withdrawal_allocation_replacement_requests where web_reference='${reference}';`).output
    expect(query(`set role bot_replacement_actions; select status from bot_actions_api.get_replacement_request_for_customer(${requestId},'SYNTHETIC-USER-1'); reset role;`).output).toBe('completed')
    expect(query("set role bot_replacement_actions; select count(*) from bot_actions_api.list_replacement_requests_for_customer_id(1); reset role;").output).toBe('0')
  })
  it('serializes concurrent replacement confirmation in the shared authoritative state machine', async () => {
    makeEligibleWebReplacementFixture()
    const requestId = query("select id from admin_actions_api.withdrawal_allocation_replacement_requests where request_reference='web-replacement-request-0001';").output
    const methodId = query("select id from public.withdrawal_payment_methods where code='usdt_wallet';").output
    const call = `set role bot_replacement_actions; select result_code from bot_actions_api.confirm_allocation_replacement(${requestId},'SYNTHETIC-USER-1',${methodId},'{"walletAddress":"SYNTHETIC-REPLACEMENT-WALLET","walletNetwork":"TRC20"}'::jsonb,'web-replacement-race-001'); reset role;`
    await Promise.all([concurrentQuery(call), concurrentQuery(call)])
    expect(query('select count(*) from public.withdrawal_payout_allocations;').output).toBe('2')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_supersessions;').output).toBe('1')
    expect(query(`set role bot_replacement_actions; select result_code from bot_actions_api.confirm_allocation_replacement(${requestId},'SYNTHETIC-USER-1',${methodId},'{"walletAddress":"SYNTHETIC-REPLACEMENT-WALLET","walletNetwork":"TRC20"}'::jsonb,'web-replacement-race-001'); reset role;`).output).toBe('duplicate')
  })
  it('fails closed for foreign, ineligible, disabled-method, and invalid-destination Web replacements', () => {
    let reference = makeEligibleWebReplacementFixture()
    const methodId = query("select id from public.withdrawal_payment_methods where code='usdt_wallet';").output
    const call = (user:number,method:string,destination:string,key:string) => `set role bot_replacement_actions; select result_code from bot_actions_api.confirm_allocation_replacement_for_customer_id(${user},'${reference}'::uuid,${method},'${destination}'::jsonb,'${key}'); reset role;`
    expect(query(call(2,methodId,'{"walletAddress":"SYNTHETIC-REPLACEMENT-WALLET","walletNetwork":"TRC20"}','web-replacement-foreign-01')).output).toBe('not_found')
    expect(query(call(1,methodId,'{"walletAddress":"short","walletNetwork":"TRC20"}','web-replacement-invalid-01')).output).toBe('conflict')
    query("update public.withdrawal_payment_methods set enabled=false where code='usdt_wallet';")
    expect(query(call(1,methodId,'{"walletAddress":"SYNTHETIC-REPLACEMENT-WALLET","walletNetwork":"TRC20"}','web-replacement-disabled01')).output).toBe('conflict')
    expect(query('select count(*) from public.withdrawal_payout_allocations;').output).toBe('1')
    expect(query('select count(*) from admin_actions_api.withdrawal_allocation_supersessions;').output).toBe('0')
    query("update public.withdrawal_payment_methods set enabled=true where code='usdt_wallet'; update public.withdrawal_payout_allocations set state='processing' where id=1;")
    expect(query(call(1,methodId,'{"walletAddress":"SYNTHETIC-REPLACEMENT-WALLET","walletNetwork":"TRC20"}','web-replacement-ineligible1')).output).toBe('conflict')
  })
  it('rolls back when the success notification cannot be enqueued', () => {
    makeFinalizationFixture()
    query("alter table public.customer_notification_outbox add constraint test_finalize_notification_failure check (event_type <> 'withdrawal_paid');")
    expect(query(finalizeCall(), true).status).not.toBe(0)
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select count(*) from public.cashback_items where state='paid';").output).toBe('0')
    query("alter table public.customer_notification_outbox drop constraint test_finalize_notification_failure;")
  })
  it.each([
    "update public.withdrawal_payout_allocations set state='processing',paid_at=null where id=2;",
    "update public.cashback_items set state='available' where id=1;",
    "update public.withdrawal_request_items set cashback_amount_usd=10.26 where cashback_item_id=1;",
  ])('rejects unsafe finalization without mutation: %s', change => {
    makeFinalizationFixture(); query(change, change.startsWith('delete from admin_actions_api.withdrawal_allocation_payouts'))
    expect(query(finalizeCall()).output).toBe('conflict')
    expect(query("select status from public.withdrawal_requests where id=1;").output).toBe('processing')
    expect(query("select count(*) from public.cashback_items where state='paid';").output).toBe('0')
  })
  it('serializes concurrent finalization requests to one transition', async () => {
    makeFinalizationFixture()
    const results = await Promise.all([concurrentQuery(finalizeCall('finalize-race-key1','finance-one')), concurrentQuery(finalizeCall('finalize-race-key2','finance-two'))])
    expect(results.sort()).toEqual(['conflict','finalized'])
    expect(query("select count(*) from public.customer_notification_outbox where dedupe_key='withdrawal_paid:1';").output).toBe('1')
  })
  it('denies finalization to public and keeps admin_actions direct DML denied', () => {
    makeFinalizationFixture()
    const signature = 'admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean)'
    const legacySignature = 'admin_actions_api.finalize_withdrawal_paid_legacy(integer,text,text,text,text,text,text,boolean)'
    expect(query(`select has_function_privilege('public','${signature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('admin_actions','${signature}','EXECUTE');`).output).toBe('t')
    expect(query(`select has_function_privilege('admin_actions','${legacySignature}','EXECUTE');`).output).toBe('f')
    expect(query("set role admin_actions; update public.withdrawal_requests set status='paid' where id=1;", true).status).not.toBe(0)
  })

  function resetOrderReconciliationFixture(parentOrderId = 'ORDER-RECON-1', claimStatus = 'awaiting_order') {
    query(`truncate public.users cascade;
      delete from public.affiliate_orders;
      delete from public.public_activity_outbox;
      truncate public.funding_batches cascade;
      truncate order_reconciliation_api.order_reconciliation_events;
      insert into public.users(id,telegram_user_id) values(1,'ORDER-TEST-CUSTOMER');
      insert into public.cashback_claims(id,order_id,user_id,status)
        values(1,'${parentOrderId}',1,'${claimStatus}');`)
  }
  function reconcileOrderCall(
    status: 'Payment Completed' | 'Buyer Confirmed Receipt' | 'Completed Settlement' | 'Invalid',
    observedAt: string,
    options: { parentOrderId?: string; subOrderId?: string; commission?: string; source?: 'scheduled'|'manual_future' } = {},
  ) {
    const parentOrderId = options.parentOrderId ?? 'ORDER-RECON-1'
    const payload = JSON.stringify([{
      subOrderId: options.subOrderId ?? 'SUB-RECON-1', orderId: parentOrderId,
      trackingId: 'bot', orderPlatform: 'AE', shipToCountry: 'DZ', orderStatus: status,
      productId: 'PRODUCT-1', productTitle: 'Synthetic product', productCount: 1,
      settledCurrency: 'USD', paidAmount: '40.00', commissionRate: '0.25',
      estimatedPaidCommission: options.commission ?? '10.00',
      estimatedFinishedCommission: options.commission ?? '10.00', finishedAmount: '40.00',
      paidTime: null, finishedTime: null, completedSettlementTime: null, createdTime: null,
      observedAt,
    }]).replace(/'/g, "''")
    return `select result_code || '|' || changed_order_count::text || '|' || items_created::text || '|' || items_settled::text || '|' || items_cancelled::text || '|' || items_reversed::text || '|' || settlement_issues::text from order_reconciliation_api.reconcile_parent_order('${parentOrderId}','${observedAt}'::timestamptz,'bot','DZ',3000,'${options.source ?? 'scheduled'}','${payload}'::jsonb);`
  }

  function reconcileChildRowsCall(
    rows: Array<{ subOrderId: string; status: 'Payment Completed'|'Buyer Confirmed Receipt'|'Completed Settlement'|'Invalid'; commission: string }>,
    observedAt: string,
    parentOrderId = 'ORDER-RECON-1',
  ) {
    const payload = JSON.stringify(rows.map((row) => ({
      subOrderId: row.subOrderId, orderId: parentOrderId, trackingId: 'bot', orderPlatform: 'AE',
      shipToCountry: 'DZ', orderStatus: row.status, productId: `PRODUCT-${row.subOrderId}`,
      productTitle: 'Synthetic product', productCount: 1, settledCurrency: 'USD', paidAmount: '40.00',
      commissionRate: '0.25', estimatedPaidCommission: row.commission,
      estimatedFinishedCommission: row.commission, finishedAmount: '40.00', paidTime: null,
      finishedTime: null, completedSettlementTime: null, createdTime: null, observedAt,
    }))).replace(/'/g, "''")
    return `select result_code from order_reconciliation_api.reconcile_parent_order('${parentOrderId}','${observedAt}'::timestamptz,'bot','DZ',3000,'scheduled','${payload}'::jsonb);`
  }

  it('uses the shared boundary for detection, exact settlement, cancellation and notification dedupe', () => {
    resetOrderReconciliationFixture()
    expect(query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z')).output).toBe('reconciled|1|1|0|0|0|0')
    expect(query("select status from cashback_claims where id=1;").output).toBe('pending')
    expect(query("select state from cashback_items where claim_id=1;").output).toBe('pending')
    expect(query("select count(*) from customer_notification_outbox where dedupe_key='order_detected:claim:1';").output).toBe('1')
    expect(query("select count(*) from public.public_activity_outbox;").output).toBe('0')
    expect(query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z')).output).toBe('stale|0|0|0|0|0|0')
    expect(query("select count(*) from customer_notification_outbox where dedupe_key='order_detected:claim:1';").output).toBe('1')
    expect(query(reconcileOrderCall('Completed Settlement','2026-09-20T11:00:00Z')).output).toBe('reconciled|1|0|1|0|0|0')
    expect(query("select state || '|' || (cashback_amount=3)::text || '|' || (source_commission=10)::text from cashback_items where claim_id=1;").output).toBe('settled_waiting_withdrawal|true|true')
    expect(query("select count(*) from customer_notification_outbox where dedupe_key='cashback_settled:claim:1:currency:USD';").output).toBe('1')
    expect(query("select event_type || '|' || amount_usd::text || '|' || country_code from public.public_activity_outbox where source_reference='cashback_item:1';").output).toBe('cashback|3.000000|DZ')
    expect(query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z')).output).toBe('reconciled|1|0|0|0|1|0')
    expect(query("select state from cashback_items where claim_id=1;").output).toBe('reversed')
    expect(query("select count(*) from customer_notification_outbox where dedupe_key='cashback_reversed:claim:1:currency:USD';").output).toBe('1')
    expect(query("select count(*) from public.public_activity_outbox where source_reference='cashback_item:1';").output).toBe('1')
  })

  it('maps one explicit parent order to one explicit child order without deriving either identifier', () => {
    resetOrderReconciliationFixture('PARENT-EXPLICIT-9001')
    query(reconcileChildRowsCall([{ subOrderId: 'CHILD-EXPLICIT-17', status: 'Payment Completed', commission: '4.00' }], '2026-09-20T10:00:00Z', 'PARENT-EXPLICIT-9001'))
    expect(query("select order_id||'|'||sub_order_id from affiliate_orders;").output).toBe('PARENT-EXPLICIT-9001|CHILD-EXPLICIT-17')
    expect(query("select count(*) from cashback_items where sub_order_id='CHILD-EXPLICIT-17';").output).toBe('1')
  })

  it('lets the runtime create only the parent claim while creating zero cashback, funding, or withdrawal state', () => {
    query('truncate public.users cascade; delete from public.affiliate_orders; truncate public.funding_batches cascade;')
    query("insert into public.users(id,telegram_user_id) values(1,'CLAIM-ONLY-CUSTOMER');")
    query("set role cashly_runtime; insert into public.cashback_claims(order_id,user_id,status) values('90071992547409931234',1,'awaiting_order'); reset role;")
    expect(query("select count(*) from cashback_claims where order_id='90071992547409931234' and user_id=1 and status='awaiting_order';").output).toBe('1')
    expect(query("select (id > 0 and web_reference is not null)::text from cashback_claims where order_id='90071992547409931234';").output).toBe('true')
    expect(query("select has_column_privilege('cashly_runtime','public.cashback_claims','id','INSERT')||'|'||has_column_privilege('cashly_runtime','public.cashback_claims','web_reference','INSERT');").output).toBe('false|false')
    expect(query('select (select count(*) from cashback_items)||\'|\'||(select count(*) from funding_batches)||\'|\'||(select count(*) from withdrawal_requests);').output).toBe('0|0|0')
    expect(query("set role cashly_runtime; update public.cashback_claims set user_id=2 where order_id='90071992547409931234'; reset role;", true).status).not.toBe(0)
    expect(query("select user_id from cashback_claims where order_id='90071992547409931234';").output).toBe('1')
  })

  it('creates independent cashback items for multiple eligible children under one parent claim', () => {
    resetOrderReconciliationFixture()
    query(reconcileChildRowsCall([
      { subOrderId: 'CHILD-A', status: 'Payment Completed', commission: '10.00' },
      { subOrderId: 'CHILD-B', status: 'Payment Completed', commission: '4.00' },
    ], '2026-09-20T10:00:00Z'))
    expect(query('select count(*) from cashback_claims;').output).toBe('1')
    expect(query('select count(*) from cashback_items;').output).toBe('2')
    expect(query("select string_agg(sub_order_id,',' order by sub_order_id) from cashback_items;").output).toBe('CHILD-A,CHILD-B')
  })

  it('keeps mixed eligible and Invalid children distinct under the same parent', () => {
    resetOrderReconciliationFixture()
    query(reconcileChildRowsCall([
      { subOrderId: 'CHILD-ELIGIBLE', status: 'Payment Completed', commission: '10.00' },
      { subOrderId: 'CHILD-INVALID', status: 'Invalid', commission: '6.00' },
    ], '2026-09-20T10:00:00Z'))
    expect(query('select status from cashback_claims;').output).toBe('pending')
    expect(query("select count(*) from cashback_items where sub_order_id='CHILD-ELIGIBLE';").output).toBe('1')
    expect(query("select count(*) from cashback_items where sub_order_id='CHILD-INVALID';").output).toBe('0')
  })

  it('settles children at different provider observation times', () => {
    resetOrderReconciliationFixture()
    query(reconcileChildRowsCall([
      { subOrderId: 'CHILD-A', status: 'Payment Completed', commission: '10.00' },
      { subOrderId: 'CHILD-B', status: 'Payment Completed', commission: '4.00' },
    ], '2026-09-20T10:00:00Z'))
    query(reconcileChildRowsCall([
      { subOrderId: 'CHILD-A', status: 'Completed Settlement', commission: '10.00' },
      { subOrderId: 'CHILD-B', status: 'Payment Completed', commission: '4.00' },
    ], '2026-09-20T11:00:00Z'))
    expect(query("select state from cashback_items where sub_order_id='CHILD-A';").output).toBe('settled_waiting_withdrawal')
    expect(query("select state from cashback_items where sub_order_id='CHILD-B';").output).toBe('pending')
    query(reconcileChildRowsCall([
      { subOrderId: 'CHILD-A', status: 'Completed Settlement', commission: '10.00' },
      { subOrderId: 'CHILD-B', status: 'Completed Settlement', commission: '4.00' },
    ], '2026-09-20T12:00:00Z'))
    expect(query("select count(*) from cashback_items where state='settled_waiting_withdrawal';").output).toBe('2')
  })

  it('fails closed when an existing child is presented under a different parent', () => {
    resetOrderReconciliationFixture()
    query(reconcileChildRowsCall([{ subOrderId: 'CHILD-SHARED', status: 'Payment Completed', commission: '10.00' }], '2026-09-20T10:00:00Z'))
    query("insert into users(id,telegram_user_id) values(2,'ORDER-TEST-CUSTOMER-2'); insert into cashback_claims(id,order_id,user_id,status) values(2,'OTHER-PARENT',2,'awaiting_order');")
    expect(query(reconcileChildRowsCall([{ subOrderId: 'CHILD-SHARED', status: 'Payment Completed', commission: '10.00' }], '2026-09-20T11:00:00Z', 'OTHER-PARENT'), true).status).not.toBe(0)
    expect(query("select order_id from affiliate_orders where sub_order_id='CHILD-SHARED';").output).toBe('ORDER-RECON-1')
  })

  it('reconciles a duplicate child idempotently without duplicate cashback', () => {
    resetOrderReconciliationFixture()
    const call = reconcileChildRowsCall([{ subOrderId: 'CHILD-ONCE', status: 'Payment Completed', commission: '10.00' }], '2026-09-20T10:00:00Z')
    query(call)
    query(call)
    expect(query("select count(*) from affiliate_orders where sub_order_id='CHILD-ONCE';").output).toBe('1')
    expect(query("select count(*) from cashback_items where sub_order_id='CHILD-ONCE';").output).toBe('1')
  })

  it('calculates cashback independently per eligible child and never changes parent ownership', () => {
    resetOrderReconciliationFixture()
    query(reconcileChildRowsCall([
      { subOrderId: 'CHILD-A', status: 'Completed Settlement', commission: '10.00' },
      { subOrderId: 'CHILD-B', status: 'Completed Settlement', commission: '4.00' },
    ], '2026-09-20T10:00:00Z'))
    expect(query("select count(*) from cashback_items where (sub_order_id='CHILD-A' and cashback_amount=3) or (sub_order_id='CHILD-B' and cashback_amount=1.2);").output).toBe('2')
    expect(query('select user_id from cashback_claims where id=1;').output).toBe('1')
  })

  it('executes the expanded order read model and exact provider/cashback filters', async () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    const listed=await listOrders({page:1,limit:25,providerStatus:'Payment Completed',cashbackState:'pending'}, {DATABASE_URL:'never-used'})
    expect(listed).toMatchObject({total:1,page:1})
    expect(listed.items[0]).toMatchObject({orderId:'ORDER-RECON-1',providerStatuses:['Payment Completed'],consistencyState:'Healthy'})
    const detail=await getOrderDetail('ORDER-RECON-1',{DATABASE_URL:'never-used'})
    expect(detail?.items[0]).toMatchObject({subOrderId:'SUB-RECON-1',financialLockLevel:'provisional',aliExpressStatus:'Payment Completed'})
    expect(JSON.stringify(detail)).not.toContain('ORDER-TEST-CUSTOMER')
  })

  it('accepts provisional commission corrections but freezes the settlement snapshot', () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z',{commission:'10.00'}))
    query(reconcileOrderCall('Payment Completed','2026-09-20T11:00:00Z',{commission:'8.00'}))
    query(reconcileOrderCall('Completed Settlement','2026-09-20T12:00:00Z',{commission:'8.00'}))
    expect(query("select (source_commission=8)::text || '|' || (cashback_amount=2.4)::text from cashback_items;").output).toBe('true|true')
    const result = query(reconcileOrderCall('Completed Settlement','2026-09-20T13:00:00Z',{commission:'7.00'})).output
    expect(result.startsWith('needs_review|')).toBe(true)
    expect(query("select (source_commission=8)::text || '|' || (cashback_amount=2.4)::text from cashback_items;").output).toBe('true|true')
  })

  it.each(['available','reserved_for_withdrawal','paid'] as const)('preserves %s cashback when the provider later reports Invalid', state => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    query(reconcileOrderCall('Completed Settlement','2026-09-20T11:00:00Z'))
    query(`update cashback_items set state='${state}',funded_at=now(),paid_at=${state === 'paid' ? 'now()' : 'null'};`)
    const result = query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z')).output
    expect(result.startsWith('needs_review|')).toBe(true)
    expect(query('select state from cashback_items;').output).toBe(state)
    expect(query("select warnings::text from order_reconciliation_api.order_reconciliation_events order by id desc limit 1;").output).toContain('provider_invalid_committed_cashback')
  })

  it('rejects sub-order reassignment and invalid state values', () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    query("insert into users(id,telegram_user_id) values(2,'ORDER-TEST-CUSTOMER-2'); insert into cashback_claims(id,order_id,user_id,status) values(2,'ORDER-RECON-2',2,'awaiting_order');")
    expect(query(reconcileOrderCall('Payment Completed','2026-09-20T11:00:00Z',{parentOrderId:'ORDER-RECON-2',subOrderId:'SUB-RECON-1'}),true).status).not.toBe(0)
    query("update affiliate_orders set tracking_id='conflicting-tracking' where sub_order_id='SUB-RECON-1';")
    expect(query(reconcileOrderCall('Payment Completed','2026-09-20T11:30:00Z'),true).status).not.toBe(0)
    expect(query("update cashback_claims set status='unknown' where id=1;",true).status).not.toBe(0)
    expect(query("update cashback_items set state='unknown';",true).status).not.toBe(0)
  })

  it('serializes scheduled and future-manual reconciliation and keeps the freshest observation', async () => {
    resetOrderReconciliationFixture()
    await Promise.all([
      concurrentQuery(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z')),
      concurrentQuery(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z')),
    ])
    expect(query("select count(*) from cashback_items where sub_order_id='SUB-RECON-1';").output).toBe('1')
    expect(query("select count(*) from customer_notification_outbox where dedupe_key='order_detected:claim:1';").output).toBe('1')
    resetOrderReconciliationFixture()
    const calls = await Promise.all([
      concurrentQuery(reconcileOrderCall('Completed Settlement','2026-09-20T12:00:00Z',{source:'manual_future'})),
      concurrentQuery(reconcileOrderCall('Invalid','2026-09-20T13:00:00Z')),
    ])
    expect(calls).toHaveLength(2)
    expect(query("select order_status from affiliate_orders where sub_order_id='SUB-RECON-1';").output).toBe('Invalid')
    expect(Number(query("select count(*) from cashback_items where sub_order_id='SUB-RECON-1';").output)).toBeLessThanOrEqual(1)
    expect(Number(query("select count(*) from customer_notification_outbox where event_type in ('cashback_cancelled','cashback_reversed');").output)).toBeLessThanOrEqual(1)
  })

  it('rolls back provider and cashback changes when notification enqueue fails', () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    query("alter table customer_notification_outbox add constraint test_order_notification_failure check (event_type <> 'cashback_settled');")
    expect(query(reconcileOrderCall('Completed Settlement','2026-09-20T11:00:00Z'),true).status).not.toBe(0)
    expect(query("select order_status from affiliate_orders;").output).toBe('Payment Completed')
    expect(query("select state from cashback_items;").output).toBe('pending')
    query('alter table customer_notification_outbox drop constraint test_order_notification_failure;')
  })

  it('rolls back reconciliation when cashback transition or audit completion fails', () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    query("alter table cashback_items add constraint test_order_transition_failure check (state <> 'settled_waiting_withdrawal');")
    expect(query(reconcileOrderCall('Completed Settlement','2026-09-20T11:00:00Z'),true).status).not.toBe(0)
    expect(query("select order_status from affiliate_orders;").output).toBe('Payment Completed')
    query('alter table cashback_items drop constraint test_order_transition_failure;')
    query("alter table order_reconciliation_api.order_reconciliation_events add constraint test_order_audit_failure check (parent_order_id <> 'ORDER-RECON-1') not valid;")
    expect(query(reconcileOrderCall('Buyer Confirmed Receipt','2026-09-20T11:30:00Z'),true).status).not.toBe(0)
    expect(query("select order_status from affiliate_orders;").output).toBe('Payment Completed')
    query('alter table order_reconciliation_api.order_reconciliation_events drop constraint test_order_audit_failure;')
  })

  it('serializes manual/shared reconciliation with funding and cannot produce a reversed funded item', async () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    query(reconcileOrderCall('Completed Settlement','2026-09-20T11:00:00Z'))
    const cashbackItemId=Number(query("select id from cashback_items where state='settled_waiting_withdrawal';").output)
    const batchId=Number(query(`set role admin_actions; select batch_id from admin_actions_api.create_funding_draft('USD',array[${cashbackItemId}],'finance-actor','finance@example.invalid','finance','reconcile-funding-create-request','reconcile-funding-create-key-01','Funding concurrency fixture');`).output)
    const funding = `set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},'3.00'::numeric,'AFFILIATE-RECON-RACE',true,'finance-actor','finance@example.invalid','finance','reconcile-funding-confirm-request','reconcile-funding-confirm-key-01','Funding concurrency fixture');`
    await Promise.all([
      concurrentQuery(funding),
      concurrentQuery(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{source:'manual_future'})),
    ])
    const state=query('select state from cashback_items;').output
    const mappings=query('select count(*) from funding_batch_items;').output
    expect(['reversed|1','available|1']).toContain(`${state}|${mappings}`)
    expect(query("select status from funding_batches where id=1;").output).toBe(state==='available'?'confirmed':'draft')
  })

  it('serializes manual/shared provider reversal with withdrawal reservation and preserves committed cashback', async () => {
    resetOrderReconciliationFixture()
    query(reconcileOrderCall('Payment Completed','2026-09-20T10:00:00Z'))
    query(reconcileOrderCall('Completed Settlement','2026-09-20T11:00:00Z'))
    query("update cashback_items set state='available',funded_at=now();")
    const reservation = `begin;
      select pg_advisory_xact_lock(hashtextextended('order-reconciliation:ORDER-RECON-1',0));
      insert into withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method) values(1,1,'requested',3,'usdt_wallet');
      with target as materialized (select id,cashback_amount from cashback_items where claim_id=1 and state='available' for update),
      reserved as (update cashback_items set state='reserved_for_withdrawal',updated_at=now() where id in(select id from target) and state='available' returning id,cashback_amount)
      insert into withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd) select 1,id,cashback_amount from reserved;
      commit;`
    await Promise.all([
      concurrentQuery(reservation),
      concurrentQuery(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{source:'manual_future'})),
    ])
    expect(query('select state from cashback_items;').output).toBe('reserved_for_withdrawal')
    expect(query('select count(*) from withdrawal_request_items;').output).toBe('1')
    expect(query("select warnings::text from order_reconciliation_api.order_reconciliation_events order by id desc limit 1;").output).toContain('provider_invalid_committed_cashback')
  })

  it('manually re-checks an unchanged known order through the shared boundary', () => {
    resetManualOrderFixture()
    const prepared = prepareManualResync()
    expect(prepared.resultCode).toBe('ready')
    expect(query(completeManualResync(prepared.attemptId,'Payment Completed','2026-09-20T10:00:00Z')).output).toBe('NO_CHANGE')
    expect(query("select count(*) from order_reconciliation_api.order_reconciliation_events where source='manual_future';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='order.resync' and outcome='completed';").output).toBe('1')
    expect(query('select count(*) from customer_notification_outbox;').output).toBe('0')
  })

  it('applies provisional settlement and invalid/reversal transitions with atomic notifications', () => {
    resetManualOrderFixture()
    let prepared = prepareManualResync('manual-resync-key-0002')
    expect(query(completeManualResync(prepared.attemptId,'Completed Settlement','2026-09-20T10:00:00Z')).output).toBe('UPDATED')
    expect(query('select state from cashback_items;').output).toBe('settled_waiting_withdrawal')
    expect(query("select count(*) from customer_notification_outbox where event_type='cashback_settled';").output).toBe('1')

    query("update admin_actions_api.order_resync_attempts set started_at=started_at-interval '2 minutes';")
    prepared = prepareManualResync('manual-resync-key-0003')
    expect(query(completeManualResync(prepared.attemptId,'Invalid','2026-09-20T11:00:00Z')).output).toBe('UPDATED')
    expect(query('select state from cashback_items;').output).toBe('reversed')
    expect(query("select count(*) from customer_notification_outbox where event_type='cashback_reversed';").output).toBe('1')
  })

  it.each(['available','reserved_for_withdrawal','paid'])('protects %s cashback from provider reversal', state => {
    resetManualOrderFixture(state)
    query("insert into funding_batches(id,status,currency,net_received_amount,received_at,eligibility_cutoff_at) values(1,'confirmed','USD',3,now(),now()); insert into funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency) values(1,1,3,'USD');")
    if (state === 'reserved_for_withdrawal' || state === 'paid') {
      query(`insert into withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method${state === 'paid' ? ',paid_at' : ''}) values(1,1,'${state === 'paid' ? 'paid' : 'processing'}',3,'usdt_wallet'${state === 'paid' ? ',now()' : ''}); insert into withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd) values(1,1,3);`)
    }
    const prepared = prepareManualResync('manual-protected-'+state.padEnd(16,'x'))
    expect(query(completeManualResync(prepared.attemptId,'Invalid','2026-09-20T10:00:00Z')).output).toBe('NEEDS_FINANCIAL_RECONCILIATION')
    expect(query('select state from cashback_items;').output).toBe(state)
    expect(query('select cashback_amount::text from cashback_items;').output).toBe('3')
  })

  it('records and deduplicates committed-cashback conflicts without changing financial rows', () => {
    resetManualOrderFixture('available')
    query("insert into funding_batches(id,status,currency,net_received_amount,received_at,eligibility_cutoff_at) values(1,'confirmed','USD',3,now(),now()); insert into funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency) values(1,1,3,'USD');")
    const before=query("select state||'|'||cashback_amount::text||'|'||source_commission::text from cashback_items;").output
    expect(query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'})).output.startsWith('needs_review|')).toBe(true)
    expect(query("select conflict_type||'|'||review_status||'|'||cashback_state from order_reconciliation_api.order_financial_reconciliation_conflicts;").output).toBe('provider_invalid_after_funding|open|available')
    const first=query("select first_detected_at::text||'|'||last_observed_at::text from order_reconciliation_api.order_financial_reconciliation_conflicts;").output
    expect(query(reconcileOrderCall('Invalid','2026-09-20T13:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'})).output.startsWith('needs_review|')).toBe(true)
    expect(query('select count(*) from order_reconciliation_api.order_financial_reconciliation_conflicts;').output).toBe('1')
    expect(query("select (first_detected_at::text||'|'||last_observed_at::text) from order_reconciliation_api.order_financial_reconciliation_conflicts;").output).not.toBe(first)
    expect(query("select state||'|'||cashback_amount::text||'|'||source_commission::text from cashback_items;").output).toBe(before)
  })

  it('shares and deduplicates conflict observations while keeping differences exact in PostgreSQL', () => {
    resetManualOrderFixture('available')
    query("insert into funding_batches(id,status,currency,net_received_amount,received_at,eligibility_cutoff_at) values(1,'confirmed','USD',3,now(),now()); insert into funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency) values(1,1,3,'USD');")
    query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012',source:'scheduled'}))
    query(reconcileOrderCall('Invalid','2026-09-20T13:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012',commission:'8',source:'manual_future'}))
    expect(query("select count(*) from order_reconciliation_api.order_financial_reconciliation_conflicts where conflict_type='provider_invalid_after_funding';").output).toBe('1')
    expect(query("select count(*) from order_reconciliation_api.order_financial_reconciliation_conflicts where conflict_type='commission_reduced_after_funding';").output).toBe('1')
    expect(query("select cashback_difference::numeric(20,2)::text||'|'||amounts_comparable::text from order_reconciliation_api.order_financial_reconciliation_conflicts_safe where conflict_type='commission_reduced_after_funding';").output).toBe('-0.60|true')
    expect(query("select last_detection_source from order_reconciliation_api.order_financial_reconciliation_conflicts where conflict_type='provider_invalid_after_funding';").output).toBe('manual_future')
  })

  it('acknowledges and resolves review state with replay and automatic reopen', () => {
    resetManualOrderFixture('available')
    query("insert into funding_batches(id,status,currency,net_received_amount,received_at,eligibility_cutoff_at) values(1,'confirmed','USD',3,now(),now()); insert into funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency) values(1,1,3,'USD');")
    query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'}))
    expect(query(`set role admin_actions; select result_code||'|'||resulting_status from admin_actions_api.review_order_financial_reconciliation_conflict(1,'acknowledge','finance-subject-1','finance@example.invalid','finance','review-request-1','review-key-00000001','Reviewed provider discrepancy');`).output).toBe('acknowledged|acknowledged')
    expect(query(`set role admin_actions; select result_code||'|'||resulting_status from admin_actions_api.review_order_financial_reconciliation_conflict(1,'acknowledge','finance-subject-1','finance@example.invalid','finance','review-request-replay','review-key-00000001','Reviewed provider discrepancy');`).output).toBe('duplicate|acknowledged')
    expect(query(reconcileOrderCall('Invalid','2026-09-20T13:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'})).output.startsWith('needs_review|')).toBe(true)
    expect(query("select review_status from order_reconciliation_api.order_financial_reconciliation_conflicts where id=1;").output).toBe('acknowledged')
    expect(query(`set role admin_actions; select result_code||'|'||resulting_status from admin_actions_api.review_order_financial_reconciliation_conflict(1,'resolve_external','finance-subject-1','finance@example.invalid','finance','review-request-2','review-key-00000002','Reviewed externally; no app adjustment');`).output).toBe('resolved_external|resolved_external')
    expect(query(reconcileOrderCall('Invalid','2026-09-20T14:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'})).output.startsWith('needs_review|')).toBe(true)
    expect(query("select review_status from order_reconciliation_api.order_financial_reconciliation_conflicts where id=1;").output).toBe('open')
    expect(query("select count(*) from order_reconciliation_api.order_financial_reconciliation_reviews;").output).toBe('3')
    expect(query("select count(*) from order_reconciliation_api.order_financial_reconciliation_reviews where review_action='reopened' and previous_status='resolved' and resulting_status='open';").output).toBe('1')
    expect(query("select cashback_amount::text||'|'||state from cashback_items;").output).toBe('3|available')
  })

  it('deduplicates canonical scans, reopens recurring findings, and system-clears only healthy invariants', async () => {
    resetManualOrderFixture('available')
    query("insert into funding_batches(id,status,currency,net_received_amount,received_at,eligibility_cutoff_at) values(1,'confirmed','USD',3,now(),now()); insert into funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency) values(1,1,3,'USD');")
    query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'}))
    const before=query("select state||'|'||cashback_amount::text||'|'||source_commission::text from cashback_items;").output
    expect(query(`set role admin_actions; select result_code||'|'||resulting_status||'|'||resolution_kind from admin_actions_api.review_financial_reconciliation_finding(1,'false_positive','finance-subject-1','finance@example.invalid','finance','false-positive-request','false-positive-key-0001','Externally verified false positive');`).output).toBe('false_positive|resolved|false_positive')

    await Promise.all([
      concurrentQuery("set role cashly_runtime; select reopened_count from order_reconciliation_api.scan_financial_reconciliation_findings('scheduled_invalid');"),
      concurrentQuery("set role cashly_runtime; select reopened_count from order_reconciliation_api.scan_financial_reconciliation_findings('scheduled_invalid');"),
    ])
    expect(query("select count(*)||'|'||min(status) from order_reconciliation_api.order_financial_reconciliation_conflicts where fingerprint='provider:1:provider_invalid_after_funding';").output).toBe('1|open')
    expect(query("select count(*) from order_reconciliation_api.order_financial_reconciliation_reviews where review_action='reopened';").output).toBe('1')

    query("update affiliate_orders set order_status='Payment Completed' where sub_order_id='123456789012';")
    expect(query("set role cashly_runtime; select system_cleared_count from order_reconciliation_api.scan_financial_reconciliation_findings('scheduled_invalid');").output).toBe('1')
    expect(query("select status||'|'||resolution_kind from order_reconciliation_api.order_financial_reconciliation_conflicts where fingerprint='provider:1:provider_invalid_after_funding';").output).toBe('resolved|system_cleared')
    expect(query("select count(*) from order_reconciliation_api.order_financial_reconciliation_reviews where review_action='system_cleared';").output).toBe('1')
    expect(query("select state||'|'||cashback_amount::text||'|'||source_commission::text from cashback_items;").output).toBe(before)
  })

  it('rolls back reconciliation and conflict when the detection audit insert fails', () => {
    resetManualOrderFixture('available')
    query("insert into funding_batches(id,status,currency,net_received_amount,received_at,eligibility_cutoff_at) values(1,'confirmed','USD',3,now(),now()); insert into funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency) values(1,1,3,'USD');")
    query("alter table admin_actions_api.admin_action_audit add constraint test_financial_conflict_audit_failure check(action_type <> 'financial_reconciliation.detected') not valid;")
    expect(query(reconcileOrderCall('Invalid','2026-09-20T12:00:00Z',{parentOrderId:manualOrderId,subOrderId:'123456789012'}),true).status).not.toBe(0)
    expect(query('select count(*) from order_reconciliation_api.order_financial_reconciliation_conflicts;').output).toBe('0')
    expect(query('select order_status from affiliate_orders;').output).toBe('Payment Completed')
    query('alter table admin_actions_api.admin_action_audit drop constraint test_financial_conflict_audit_failure;')
  })

  it('keeps review function grants and safe read roles narrow', () => {
    const signature='admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text)'
    expect(query(`select has_function_privilege('admin_actions','${signature}','EXECUTE');`).output).toBe('t')
    for(const role of ['public','admin_readonly','bot_replacement_actions']) expect(query(`select has_function_privilege('${role}','${signature}','EXECUTE');`).output).toBe('f')
    expect(query("select has_table_privilege('admin_actions','order_reconciliation_api.order_financial_reconciliation_conflicts','INSERT,UPDATE,DELETE');").output).toBe('f')
    expect(query("select has_table_privilege('admin_readonly','order_reconciliation_api.order_financial_reconciliation_conflicts_safe','SELECT');").output).toBe('t')
    expect(query("select has_table_privilege('admin_readonly','order_reconciliation_api.order_financial_reconciliation_reviews_safe','INSERT,UPDATE,DELETE');").output).toBe('f')
    expect(query("select has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','SELECT,INSERT,UPDATE');").output).toBe('t')
    expect(query("select has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_conflicts','DELETE,TRUNCATE');").output).toBe('f')
    expect(query("select has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews','SELECT,INSERT');").output).toBe('t')
    expect(query("select has_table_privilege('admin_action_executor','order_reconciliation_api.order_financial_reconciliation_reviews','UPDATE,DELETE,TRUNCATE');").output).toBe('f')
    expect(query("select pg_get_userbyid(relowner) from pg_class where oid='order_reconciliation_api.order_financial_reconciliation_conflicts'::regclass;").output).toBe('order_reconciliation_data_owner')
    expect(query("select (not rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)::text from pg_roles where rolname='order_reconciliation_data_owner';").output).toBe('true')
    expect(query("select exists(select 1 from pg_auth_members m join pg_roles parent on parent.oid=m.roleid join pg_roles member on member.oid=m.member where parent.rolname='order_reconciliation_data_owner' and member.rolname in ('admin_actions','admin_readonly','admin_action_executor','bot_replacement_actions'))::text;").output).toBe('false')
  })

  it('returns the stored result for replay and enforces cooldown before another provider fetch', () => {
    resetManualOrderFixture()
    const prepared = prepareManualResync()
    query(completeManualResync(prepared.attemptId,'Payment Completed','2026-09-20T10:00:00Z'))
    expect(prepareManualResync()).toEqual({ resultCode:'duplicate', attemptId:prepared.attemptId })
    const cooldown = prepareManualResync('manual-resync-key-0004','other-finance-actor')
    expect(cooldown.resultCode).toBe('cooldown')
    expect(query("select count(*) from order_reconciliation_api.order_reconciliation_events where source='manual_future';").output).toBe('1')
    expect(query("select count(*) from customer_notification_outbox;").output).toBe('0')
  })

  it('serializes concurrent completion replay and creates one reconciliation event', async () => {
    resetManualOrderFixture()
    const prepared = prepareManualResync()
    const call = completeManualResync(prepared.attemptId,'Completed Settlement','2026-09-20T10:00:00Z')
    const results = await Promise.all([concurrentQuery(call),concurrentQuery(call)])
    expect(results.sort()).toEqual(['UPDATED','UPDATED'])
    expect(query("select count(*) from order_reconciliation_api.order_reconciliation_events where source='manual_future';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='order.resync';").output).toBe('1')
    expect(query("select count(*) from customer_notification_outbox where event_type='cashback_settled';").output).toBe('1')
  })

  it('rejects a stale manual observation after a newer scheduled reconciliation', () => {
    resetManualOrderFixture()
    const prepared = prepareManualResync()
    query(`select * from order_reconciliation_api.reconcile_parent_order('${manualOrderId}',
      '2026-09-20T12:00:00Z','bot','DZ',3000,'scheduled',
      '${manualPayload('Buyer Confirmed Receipt','2026-09-20T12:00:00Z')}'::jsonb);`)
    expect(query(completeManualResync(prepared.attemptId,'Payment Completed','2026-09-20T10:00:00Z')).output).toBe('STALE_PROVIDER_RESPONSE')
    expect(query('select order_status from affiliate_orders;').output).toBe('Buyer Confirmed Receipt')
  })

  it('rolls back shared reconciliation, notification, audit, and idempotency completion together', () => {
    resetManualOrderFixture()
    const prepared = prepareManualResync()
    query("alter table admin_actions_api.admin_action_audit add constraint test_manual_resync_audit_failure check (action_type <> 'order.resync') not valid;")
    expect(query(completeManualResync(prepared.attemptId,'Completed Settlement','2026-09-20T10:00:00Z'),true).status).not.toBe(0)
    expect(query('select order_status from affiliate_orders;').output).toBe('Payment Completed')
    expect(query('select state from cashback_items;').output).toBe('pending')
    expect(query('select count(*) from customer_notification_outbox;').output).toBe('0')
    expect(query("select status from admin_actions_api.order_resync_attempts where id=1;").output).toBe('fetching')
    query('alter table admin_actions_api.admin_action_audit drop constraint test_manual_resync_audit_failure;')
  })

  it('keeps manual resync privileges function-only and denies bot, read, and public roles', () => {
    const prepareSignature='admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)'
    const completeSignature='admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)'
    expect(query(`select has_function_privilege('admin_actions','${prepareSignature}','EXECUTE');`).output).toBe('t')
    expect(query(`select has_function_privilege('admin_actions','${completeSignature}','EXECUTE');`).output).toBe('t')
    expect(query(`select has_function_privilege('public','${completeSignature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('admin_readonly','${completeSignature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('bot_replacement_actions','${completeSignature}','EXECUTE');`).output).toBe('f')
    expect(query("select has_table_privilege('admin_actions','public.affiliate_orders','INSERT,UPDATE,DELETE');").output).toBe('f')
    expect(query("select has_table_privilege('admin_actions','public.cashback_items','INSERT,UPDATE,DELETE');").output).toBe('f')
    expect(query("select has_table_privilege('admin_actions','admin_actions_api.order_resync_attempts','INSERT,UPDATE,DELETE');").output).toBe('f')
  })

  it('keeps the read and execution privilege boundaries narrow', () => {
    expect(query("select has_table_privilege('admin_readonly','public.funding_batch_items','SELECT');").output).toBe('t')
    expect(query("select has_table_privilege('admin_readonly','public.funding_batch_items','INSERT,UPDATE,DELETE');").output).toBe('f')
    const signature='order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)'
    expect(query(`select has_function_privilege('public','${signature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('admin_actions','${signature}','EXECUTE');`).output).toBe('f')
    expect(query(`select has_function_privilege('neondb_owner','${signature}','EXECUTE');`).output).toBe('t')
    expect(query("select has_column_privilege('admin_action_executor','public.funding_batch_items','id','UPDATE');").output).toBe('t')
    expect(query("select has_column_privilege('admin_action_executor','public.funding_batch_items','cashback_amount','UPDATE');").output).toBe('f')
    expect(query("select has_column_privilege('admin_action_executor','public.withdrawal_request_items','id','UPDATE');").output).toBe('t')
    expect(query("select has_column_privilege('admin_action_executor','public.withdrawal_request_items','cashback_amount_usd','UPDATE');").output).toBe('f')
    expect(query("set role admin_actions; update cashback_items set state='paid';",true).status).not.toBe(0)
  })

  it('creates a frozen exact-decimal draft and confirms funds with atomic availability and notification', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const create=`set role admin_actions; select result_code||'|'||batch_id::text||'|'||item_count::text||'|'||total::text from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-request','funding-create-key-0001','Affiliate statement matched');`
    const created=query(create).output.split('|');expect(created[0]).toBe('created');const batchId=Number(created[1]);expect(created.slice(2)).toEqual(['1','3'])
    expect(query("select status||'|'||item_count::text||'|'||coalesce(net_received_amount::text,'') from funding_batches where id="+batchId+";").output).toBe('draft|1|')
    expect(query("select state||'|'||(funded_at is null)::text from cashback_items;").output).toBe('settled_waiting_withdrawal|true')
    expect(query('select count(*) from customer_notification_outbox;').output).toBe('0')
    const confirm=`set role admin_actions; select result_code||'|'||funded_total::text||'|'||item_count::text from admin_actions_api.confirm_funding_received(${batchId},'3.00'::numeric,'AFFILIATE-RECEIPT-001',true,'finance-actor','finance@example.invalid','finance','funding-confirm-request','funding-confirm-key-0001','Confirmed against external affiliate receipt');`
    expect(query(confirm).output).toBe('confirmed|3|1')
    expect(query("select status||'|'||net_received_amount::text||'|'||external_reference from funding_batches where id="+batchId+";").output).toBe('confirmed|3.00|AFFILIATE-RECEIPT-001')
    expect(query("select state||'|'||cashback_amount::text||'|'||(funded_at is not null)::text from cashback_items;").output).toBe('available|3|true')
    expect(query("select event_type||'|'||dedupe_key from customer_notification_outbox;").output).toBe(`cashback_available|cashback_available:1:${batchId}`)
    expect(query(confirm).output).toBe('duplicate|3|1')
    expect(query(`select count(*) from customer_notification_outbox where dedupe_key='cashback_available:1:${batchId}';`).output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='funding.confirm' and outcome='completed';").output).toBe('1')
  })

  it('cancels only an untouched draft and frees its exact item selection without making cashback available', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const created=query("set role admin_actions; select result_code||'|'||batch_id::text from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-request','funding-create-key-0002','Statement pending confirmation');").output.split('|');const batchId=Number(created[1]);
    expect(created[0]).toBe('created')
    const cancel=`set role admin_actions; select result_code from admin_actions_api.cancel_funding_draft(${batchId},'finance-actor','finance@example.invalid','finance','funding-cancel-request','funding-cancel-key-0001','Statement was duplicated');`
    expect(query(cancel).output).toBe('cancelled')
    expect(query(cancel).output).toBe('duplicate')
    expect(query(`set role admin_actions; select result_code from admin_actions_api.cancel_funding_draft(${batchId},'finance-other','finance@example.invalid','finance','funding-cancel-different-request','funding-cancel-different-key01','Reviewed after cancellation');`).output).toBe('conflict')
    expect(query(`select status||'|'||(cancelled_at is not null)::text from funding_batches where id=${batchId};`).output).toBe('cancelled|true')
    expect(query("select state from cashback_items;").output).toBe('settled_waiting_withdrawal')
    expect(query(`select reservation_state from funding_batch_items where funding_batch_id=${batchId};`).output).toBe('released')
    expect(query('select count(*) from customer_notification_outbox;').output).toBe('0')
    expect(query("set role admin_actions; select result_code from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-next-request','funding-create-next-key-001','Fresh statement selection');").output).toBe('created')
    expect(query("select string_agg(reservation_state,',' order by id) from funding_batch_items;").output).toBe('released,active')
  })

  it('rolls back funding state, snapshot, notification, audit and idempotency when audit fails', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const created=query("set role admin_actions; select result_code||'|'||batch_id::text from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-request','funding-create-key-0003','Statement pending confirmation');").output.split('|');const batchId=Number(created[1]);expect(created[0]).toBe('created')
    query("alter table admin_actions_api.admin_action_audit add constraint test_funding_audit_failure check (action_type <> 'funding.confirm') not valid;")
    const confirm=`set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},3,'AFFILIATE-RECEIPT-002',true,'finance-actor','finance@example.invalid','finance','funding-confirm-request','funding-confirm-key-0002','Confirmed against statement');`
    expect(query(confirm,true).status).not.toBe(0)
    expect(query(`select status from funding_batches where id=${batchId};`).output).toBe('draft')
    expect(query("select state from cashback_items;").output).toBe('settled_waiting_withdrawal')
    expect(query('select count(*) from funding_batch_items;').output).toBe('1')
    expect(query('select count(*) from customer_notification_outbox;').output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='funding.confirm';").output).toBe('0')
    query('alter table admin_actions_api.admin_action_audit drop constraint test_funding_audit_failure;')
  })

  it('rolls back funding, notification, audit and idempotency when notification enqueue fails', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const created=query("set role admin_actions; select result_code||'|'||batch_id::text from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-request','funding-create-key-0004','Statement pending confirmation');").output.split('|');const batchId=Number(created[1]);expect(created[0]).toBe('created')
    query("alter table public.customer_notification_outbox add constraint test_funding_notification_failure check (event_type <> 'cashback_available') not valid;")
    const confirm=`set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},3,'AFFILIATE-RECEIPT-003',true,'finance-actor','finance@example.invalid','finance','funding-confirm-request','funding-confirm-key-0003','Confirmed against statement');`
    expect(query(confirm,true).status).not.toBe(0)
    expect(query(`select status from funding_batches where id=${batchId};`).output).toBe('draft')
    expect(query("select state from cashback_items;").output).toBe('settled_waiting_withdrawal')
    expect(query('select count(*) from customer_notification_outbox;').output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='funding.confirm';").output).toBe('0')
    query('alter table public.customer_notification_outbox drop constraint test_funding_notification_failure;')
  })

  it('replays draft creation idempotently and rejects a second active selection with a new key', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const create="set role admin_actions; select result_code||'|'||batch_id::text from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-replay-request','funding-create-replay-key01','Same exact selection reviewed');"
    const first=query(create).output
    const replay=query(create).output
    expect(first.startsWith('created|')).toBe(true)
    expect(replay).toBe(`duplicate|${first.split('|')[1]}`)
    expect(query("set role admin_actions; select result_code from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-different-request','funding-create-different-key01','Second selection attempt');").output).toBe('conflict')
    expect(query('select count(*) from funding_batches;').output).toBe('1')
    expect(query('select count(*) from funding_batch_items;').output).toBe('1')
  })

  it('serializes two draft creations for the same selected cashback item', async () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const create=(key:string,req:string)=>`set role admin_actions; select result_code from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','${req}','${key}','Statement selection reviewed');`
    const results=await Promise.all([concurrentQuery(create('funding-create-race-key-0001','funding-create-race-a')),concurrentQuery(create('funding-create-race-key-0002','funding-create-race-b'))])
    expect(results.map((value)=>value.trim()).sort()).toEqual(['conflict','created'])
    expect(query('select count(*) from funding_batch_items;').output).toBe('1')
    expect(query("select count(*) from funding_batches where status='draft';").output).toBe('1')
  }, 15000)

  it('serializes two confirmation attempts and emits one financial transition and notice', async () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const created=query("set role admin_actions; select batch_id from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-create-request','funding-create-key-0005','Statement pending confirmation');").output
    const batchId=Number(created)
    const confirm=(actor:string,key:string,req:string)=>`set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},3,'AFFILIATE-RECEIPT-RACE',true,'${actor}','finance@example.invalid','finance','${req}','${key}','Confirmed against statement');`
    const results=await Promise.all([concurrentQuery(confirm('finance-actor-a','funding-confirm-race-key-001','funding-confirm-race-a')),concurrentQuery(confirm('finance-actor-b','funding-confirm-race-key-002','funding-confirm-race-b'))])
    expect(results.map((value)=>value.trim()).sort()).toEqual(['confirmed','conflict'])
    expect(query("select state from cashback_items;").output).toBe('available')
    expect(query("select status from funding_batches where id="+batchId+";").output).toBe('confirmed')
    expect(query("select count(*) from customer_notification_outbox where event_type='cashback_available';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='funding.confirm' and outcome='completed';").output).toBe('1')
  })

  it('rejects excess receipt exactly and rolls back every confirmation side effect', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const batchId=Number(query("set role admin_actions; select batch_id from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-exact-create-request','funding-exact-create-key-01','Statement selection reviewed');").output)
    const confirmation=`set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},'3.01'::numeric,'AFFILIATE-RECEIPT-EXACT',true,'finance-actor','finance@example.invalid','finance','funding-exact-confirm-request','funding-exact-confirm-key-01','Receipt must exactly match the batch');`
    expect(query(confirmation,true).status).not.toBe(0)
    expect(query(`select status from funding_batches where id=${batchId};`).output).toBe('draft')
    expect(query("select state from cashback_items;").output).toBe('settled_waiting_withdrawal')
    expect(query(`select reservation_state from funding_batch_items where funding_batch_id=${batchId};`).output).toBe('active')
    expect(query("select count(*) from customer_notification_outbox where event_type='cashback_available';").output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='funding.confirm' and outcome='completed';").output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_idempotency where action_type='funding.confirm';").output).toBe('0')
  })

  it('preserves confirmed funding snapshots and terminal batch fields against later edits', () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const batchId=Number(query("set role admin_actions; select batch_id from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-immutable-create-request','funding-immutable-create-key-01','Statement selection reviewed');").output)
    query(`set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},'3.00'::numeric,'AFFILIATE-RECEIPT-IMMUTABLE',true,'finance-actor','finance@example.invalid','finance','funding-immutable-confirm-request','funding-immutable-confirm-key-01','Receipt matches the frozen batch');`)
    const before=query(`select status||'|'||net_received_amount::text||'|'||external_reference||'|'||confirmed_at::text from funding_batches where id=${batchId};`).output
    expect(query(`update funding_batches set external_reference='ALTERED' where id=${batchId};`,true).status).not.toBe(0)
    expect(query(`select status||'|'||net_received_amount::text||'|'||external_reference||'|'||confirmed_at::text from funding_batches where id=${batchId};`).output).toBe(before)
    expect(query("update funding_batch_items set cashback_amount=99 where funding_batch_id="+batchId+";",true).status).not.toBe(0)
  })

  it('serializes confirm against cancel and preserves one terminal outcome', async () => {
    resetManualOrderFixture('settled_waiting_withdrawal')
    query("update cashback_items set settled_at='2026-09-20T10:00:00Z' where id=1;")
    const batchId=Number(query("set role admin_actions; select batch_id from admin_actions_api.create_funding_draft('USD',array[1],'finance-actor','finance@example.invalid','finance','funding-terminal-race-create','funding-terminal-race-key01','Statement selection reviewed');").output)
    const confirm=`set role admin_actions; select result_code from admin_actions_api.confirm_funding_received(${batchId},'3.00'::numeric,'AFFILIATE-TERMINAL-RACE',true,'finance-confirm','finance@example.invalid','finance','funding-terminal-race-confirm','funding-terminal-confirm-key01','Receipt reviewed and matched');`
    const cancel=`set role admin_actions; select result_code from admin_actions_api.cancel_funding_draft(${batchId},'finance-cancel','finance@example.invalid','finance','funding-terminal-race-cancel','funding-terminal-cancel-key01','Duplicate draft reviewed');`
    const results=await Promise.all([concurrentQuery(confirm),concurrentQuery(cancel)])
    const outcomes=results.map(value=>value.trim()).sort()
    expect([JSON.stringify(['cancelled','conflict']),JSON.stringify(['confirmed','conflict'])]).toContain(JSON.stringify(outcomes))
    const status=query(`select status from funding_batches where id=${batchId};`).output
    expect(['confirmed','cancelled']).toContain(status)
    expect(query('select state from cashback_items;').output).toBe(status==='confirmed'?'available':'settled_waiting_withdrawal')
    expect(query("select count(*) from customer_notification_outbox where event_type='cashback_available';").output).toBe(status==='confirmed'?'1':'0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='funding.confirm' and outcome='completed';").output).toBe(status==='confirmed'?'1':'0')
    const replay=query(cancel).output
    if(status==='cancelled')expect(replay).toBe('duplicate')
  })

  it('versions typed business settings with compare-and-set, replay, and isolated privileges',()=>{
    const beforeMinimum=query("select id::text||'|'||numeric_value::text from admin_actions_api.business_setting_versions where setting_code='minimum_withdrawal_usd' and effective_to is null;").output
    const [minimumVersion,minimumValue]=beforeMinimum.split('|')
    const updateMinimum=query(`set role admin_actions; select result_code||'|'||version_id::text||'|'||value::text from admin_actions_api.set_minimum_withdrawal_usd('5.25'::numeric,${minimumVersion},'settings-finance-actor','finance@example.invalid','finance','settings-minimum-request','settings-minimum-key-0001','Adjust future withdrawal eligibility');`).output
    expect(updateMinimum).toMatch(/^updated\|\d+\|5\.25$/)
    const updatedMinimum=query("select id::text||'|'||numeric_value::text from admin_actions_api.business_setting_versions where setting_code='minimum_withdrawal_usd' and effective_to is null;").output
    const [updatedVersion]=updatedMinimum.split('|')
    const countBeforeReplay=query("select count(*) from admin_actions_api.business_setting_versions where setting_code='minimum_withdrawal_usd';").output
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_minimum_withdrawal_usd('5.25'::numeric,${minimumVersion},'settings-finance-actor','finance@example.invalid','finance','settings-minimum-replay','settings-minimum-key-0001','Adjust future withdrawal eligibility');`).output).toBe('duplicate')
    expect(query("select count(*) from admin_actions_api.business_setting_versions where setting_code='minimum_withdrawal_usd';").output).toBe(countBeforeReplay)
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_minimum_withdrawal_usd('6.00'::numeric,${minimumVersion},'settings-other-finance','finance@example.invalid','finance','settings-minimum-stale','settings-minimum-key-0002','Attempt from stale settings page');`).output).toBe('stale')
    const restoreMinimum=query(`set role admin_actions; select result_code from admin_actions_api.set_minimum_withdrawal_usd('${minimumValue}'::numeric,${updatedVersion},'settings-finance-actor','finance@example.invalid','finance','settings-minimum-restore','settings-minimum-key-0003','Restore isolated fixture setting');`).output
    expect(restoreMinimum).toBe('updated')

    const beforeShare=query("select id::text||'|'||integer_value::text from admin_actions_api.business_setting_versions where setting_code='customer_share_bps' and effective_to is null;").output
    const [shareVersion,shareBps]=beforeShare.split('|')
    const itemSnapshots=query("select string_agg(id::text||':'||coalesce(customer_share_bps::text,'null'),',' order by id) from cashback_items;").output
    const updatedShare=query(`set role admin_actions; select result_code||'|'||version_id::text from admin_actions_api.set_customer_share_bps(7000,${shareVersion},'settings-finance-actor','finance@example.invalid','finance','settings-share-request','settings-share-key-0001','Adjust future cashback share');`).output
    expect(updatedShare).toMatch(/^updated\|\d+$/)
    expect(query("select string_agg(id::text||':'||coalesce(customer_share_bps::text,'null'),',' order by id) from cashback_items;").output).toBe(itemSnapshots)
    const updatedShareVersion=updatedShare.split('|')[1]
    expect(query(`set role admin_actions; select result_code from admin_actions_api.set_customer_share_bps(${shareBps},${updatedShareVersion},'settings-finance-actor','finance@example.invalid','finance','settings-share-restore','settings-share-key-0002','Restore isolated fixture setting');`).output).toBe('updated')

    expect(query("set role admin_actions; update admin_actions_api.business_setting_versions set integer_value=1 where setting_code='customer_share_bps';",true).status).not.toBe(0)
    expect(query("set role admin_readonly; select count(*) from admin_actions_api.business_setting_current_safe;",true).status).toBe(0)
    expect(query("set role admin_readonly; update admin_actions_api.business_setting_versions set integer_value=1;",true).status).not.toBe(0)
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)','EXECUTE')||'|'||has_function_privilege('bot_replacement_actions','admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)','EXECUTE')||'|'||coalesce((select bool_or(x.privilege_type='EXECUTE') from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where p.oid='admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text)'::regprocedure and x.grantee=0),false);").output).toBe('true|false|false')
    expect(query("select has_table_privilege('admin_actions','public.withdrawal_requests','UPDATE')||'|'||has_table_privilege('admin_actions','admin_actions_api.business_setting_versions','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('bot_replacement_actions','admin_actions_api.business_setting_versions','INSERT,UPDATE,DELETE');").output).toBe('false|false|false')
  })
  it('records safe scheduled-run history once and keeps reads/writes isolated by role',()=>{
    const call="set role neondb_owner; select operations_api.record_scheduled_job_run('00000000-0000-4000-8000-000000000044'::uuid,'payment_discovery','succeeded',now()-interval '2 seconds',2000,3,2,1,1,0,0,null); reset role;"
    query("insert into operations_api.scheduled_job_runs(run_id,job_type,status,started_at,completed_at,duration_ms) values('00000000-0000-4000-8000-000000000045'::uuid,'invalid','succeeded',now()-interval '91 days',now()-interval '91 days',1);")
    expect(query(call).status).toBe(0)
    expect(query(call).status).toBe(0)
    expect(query("select count(*) from operations_api.scheduled_job_runs where run_id='00000000-0000-4000-8000-000000000044';").output).toBe('1')
    expect(query("select count(*) from operations_api.scheduled_job_runs where run_id='00000000-0000-4000-8000-000000000045';").output).toBe('0')
    expect(query("set role admin_readonly; select count(*) from operations_api.scheduled_job_runs; reset role;").status).toBe(0)
    expect(query("set role admin_readonly; insert into operations_api.scheduled_job_runs(run_id,job_type,status,started_at,duration_ms) values(gen_random_uuid(),'invalid','succeeded',now(),0);",true).status).not.toBe(0)
    expect(query("select has_function_privilege('neondb_owner','operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)','EXECUTE')||'|'||has_function_privilege('admin_actions','operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)','EXECUTE')||'|'||has_function_privilege('bot_replacement_actions','operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)','EXECUTE')||'|'||coalesce((select bool_or(x.privilege_type='EXECUTE') from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where p.oid='operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)'::regprocedure and x.grantee=0),false);").output).toBe('true|false|false|false')
    expect(query("select has_table_privilege('neondb_owner','admin_actions_api.order_resync_action_safe','SELECT')||'|'||has_table_privilege('admin_readonly','admin_actions_api.order_resync_action_safe','SELECT')||'|'||has_table_privilege('bot_replacement_actions','admin_actions_api.order_resync_action_safe','SELECT');").output).toBe('true|true|false')
  })
  it('upgrades the previous schema with a narrow active replacement aggregate',()=>{
    expect(operationsUpgradeAppliedFromPreviousVersion).toBe(true)
    expect(query("select has_table_privilege('admin_readonly','admin_actions_api.withdrawal_allocation_replacement_requests','SELECT')::text;").output).toBe('false')
    expect(query("select has_function_privilege('admin_readonly','operations_api.active_replacement_request_count()','EXECUTE')::text;").output).toBe('true')
    for(const role of ['public','admin_actions','bot_replacement_actions']){
      expect(query(`select has_function_privilege('${role}','operations_api.active_replacement_request_count()','EXECUTE')::text;`).output).toBe('false')
    }
    expect(query("set role admin_readonly; select operations_api.active_replacement_request_count(); reset role;").output).toBe('0')

    makeSplitProcessingFixture()
    query(`begin; set constraints all deferred;
      update public.withdrawal_payout_allocations set amount_usd=1.02500006 where id=1;
      insert into public.withdrawal_payout_allocations(
      id,withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,
      payout_currency_snapshot,destination_type_snapshot,destination_data,amount_usd,state,processing_at
    ) select generated.id,source.withdrawal_request_id,source.payment_method_id,source.method_code_snapshot,
      source.method_display_name_snapshot,source.payout_currency_snapshot,source.destination_type_snapshot,
      source.destination_data,source.amount_usd,source.state,source.processing_at
      from public.withdrawal_payout_allocations source cross join generate_series(2,5) generated(id)
      where source.id=1; commit;`)
    const replacement=(allocation:number,status:string,expiry:string,reference:string)=>`insert into admin_actions_api.withdrawal_allocation_replacement_requests(
      withdrawal_id,original_allocation_id,customer_id,exact_amount_usd,status,requested_by_actor_type,
      requested_by_actor_reference,finance_reason,expires_at,request_reference
    ) values(1,${allocation},1,5.1250003,'${status}','cloudflare_access','fixture-finance',
      'Isolated aggregate fixture',${expiry},'${reference}');`
    query(replacement(1,'pending_customer',"now()+interval '1 hour'",'operations-active-1'))
    expect(query("set role admin_readonly; select operations_api.active_replacement_request_count(); reset role;").output).toBe('1')
    query(replacement(2,'pending_customer',"now()+interval '2 hours'",'operations-active-2'))
    query(replacement(3,'pending_customer',"now()-interval '1 second'",'operations-expired-pending'))
    query(replacement(4,'completed',"now()+interval '1 hour'",'operations-completed'))
    query(replacement(5,'cancelled',"now()+interval '1 hour'",'operations-cancelled'))
    expect(query("set role admin_readonly; select operations_api.active_replacement_request_count(); reset role;").output).toBe('2')
    expect(query("set role admin_readonly; select count(*) from admin_actions_api.withdrawal_allocation_replacement_requests;",true).status).not.toBe(0)
  })
  it('upgrades existing users to constrained Arabic locale without changing financial records',()=>{
    expect(localeUpgradeAppliedFromPreviousVersion).toBe(true)
    expect(query("insert into public.users(id,telegram_user_id,locale) values(1001,'SYNTHETIC-LOCALE-EN','en'),(1002,'SYNTHETIC-LOCALE-FR','fr');").status).toBe(0)
    expect(query("insert into public.users(id,telegram_user_id,locale) values(1003,'SYNTHETIC-LOCALE-BAD','de');",true).status).not.toBe(0)
    expect(query("select string_agg(locale,',' order by locale) from public.users where telegram_user_id like 'SYNTHETIC-LOCALE-%';").output).toBe('en,fr')
  })
  it('upgrades the previous schema with durable support and Activity outboxes',()=>{
    expect(supportActivityUpgradeAppliedFromPreviousVersion).toBe(true)
    expect(query("select (to_regclass('public.support_tickets') is not null and to_regclass('public.public_activity_outbox') is not null)::text;").output).toBe('true')
  })
  it('upgrades existing Telegram customers into canonical identities without changing user IDs',()=>{
    expect(identityUpgradeAppliedFromPreviousVersion).toBe(true)
    query("insert into public.users(id,telegram_user_id,telegram_username,locale) values(3001,'3001001','legacy_name','ar');")
    const before=query("select count(*)::text||'|'||min(id)::text from public.users where telegram_user_id='3001001';").output
    expect(query("select resolution||'|'||user_id::text from public.resolve_verified_telegram_identity('oidc-subject-existing','3001001','updated_name');").output).toBe('linked|3001')
    expect(query("select resolution||'|'||user_id::text from public.resolve_verified_telegram_identity('oidc-subject-existing','3001001','updated_name');").output).toBe('existing|3001')
    expect(query("select count(*)::text||'|'||min(id)::text from public.users where telegram_user_id='3001001';").output).toBe(before)
    expect(query("select count(*) from public.customer_identities where user_id=3001 and provider='telegram' and provider_subject='oidc-subject-existing' and provider_user_id='3001001';").output).toBe('1')
  })
  it('preserves existing customers as confirmed DZ while new customers must confirm destination',()=>{
    expect(destinationCountryUpgradeAppliedFromPreviousVersion).toBe(true)
    query("insert into public.users(id,telegram_user_id) values(3052,'SYNTHETIC-NEW-COUNTRY');")
    expect(query("select destination_country_code||'|'||(destination_country_confirmed_at is null)::text from public.users where id=3052;").output).toBe('DZ|true')
    expect(query("update public.users set destination_country_code='fr' where id=3052;",true).status).not.toBe(0)
    expect(query("update public.users set destination_country_code='FRA' where id=3052;",true).status).not.toBe(0)
  })
  it('keeps locale, destination, financial state, and historical order country independent',()=>{
    query("insert into public.users(id,telegram_user_id) values(3052,'SYNTHETIC-COUNTRY-HISTORY');")
    query("update public.users set locale='fr',destination_country_code='DZ',destination_country_confirmed_at=now() where id=3052;")
    query("insert into public.cashback_claims(id,order_id,user_id,status) values(3052,'COUNTRY-HISTORY-ORDER',3052,'pending');")
    query("insert into public.affiliate_orders(sub_order_id,order_id,tracking_id,ship_to_country,order_status) values('COUNTRY-HISTORY-SUB','COUNTRY-HISTORY-ORDER','bot','DZ','Payment Completed');")
    const beforeFinancial=query("select count(*) from public.withdrawal_requests where user_id=3052;").output
    query("update public.users set destination_country_code='FR' where id=3052;")
    expect(query("select locale||'|'||destination_country_code from public.users where id=3052;").output).toBe('fr|FR')
    expect(query("select ship_to_country from public.affiliate_orders where sub_order_id='COUNTRY-HISTORY-SUB';").output).toBe('DZ')
    expect(query("select count(*) from public.withdrawal_requests where user_id=3052;").output).toBe(beforeFinancial)
    query("update public.users set locale='en' where id=3052;")
    expect(query("select locale||'|'||destination_country_code from public.users where id=3052;").output).toBe('en|FR')
  })
  it('creates one canonical customer under concurrent first Telegram web login',async()=>{
    query("select setval(pg_get_serial_sequence('public.users','id'),greatest((select coalesce(max(id),1) from public.users),1),true);")
    const call="select resolution||'|'||user_id::text from public.resolve_verified_telegram_identity('oidc-subject-concurrent','3002002','new_customer');"
    const results=await Promise.all([concurrentQuery(call),concurrentQuery(call)])
    expect(results.sort()).toEqual(expect.arrayContaining([
      expect.stringMatching(/^(created|existing)\|\d+$/),
      expect.stringMatching(/^(created|existing)\|\d+$/),
    ]))
    expect(results.filter(value=>value.startsWith('created|'))).toHaveLength(1)
    expect(query("select count(*) from public.users where telegram_user_id='3002002';").output).toBe('1')
    expect(query("select count(*) from public.customer_identities where provider='telegram' and provider_user_id='3002002';").output).toBe('1')
  })
  it('fails closed when signed Telegram subject and user ID point to different customers',()=>{
    query("insert into public.users(id,telegram_user_id) values(3003,'3003003'),(3004,'3004004'); insert into public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at) values(3003,'telegram','conflicting-subject','3003003',now()),(3004,'telegram','other-subject','3004004',now());")
    expect(query("select * from public.resolve_verified_telegram_identity('conflicting-subject','3004004',null);",true).status).not.toBe(0)
    expect(query("select * from public.resolve_verified_telegram_identity('changed-subject','3003003',null);",true).status).not.toBe(0)
    expect(query("select count(*) from public.users where id in (3003,3004);").output).toBe('2')
  })
  it('keeps customer auth tables private and the resolver narrowly executable',()=>{
    expect(query("select has_table_privilege('public','public.customer_identities','SELECT,INSERT,UPDATE,DELETE')::text||'|'||has_table_privilege('public','public.customer_web_sessions','SELECT,INSERT,UPDATE,DELETE')::text||'|'||has_function_privilege('public','public.resolve_verified_telegram_identity(text,text,text)','EXECUTE')::text;").output).toBe('false|false|false')
    expect(query("select prosecdef::text||'|'||(proconfig @> array['search_path=pg_catalog, public'])::text from pg_proc where oid='public.resolve_verified_telegram_identity(text,text,text)'::regprocedure;").output).toBe('false|true')
  })
  it('captures verified Google email for Admin-only search without exposing it to the runtime role',async()=>{
    const env={DATABASE_URL:'local-fixture'}
    const linkedBefore=(await getTelegramCustomerMetrics(env)).linkedCustomers
    query("insert into public.users(id,locale) values(390072,'en'); insert into public.customer_identities(user_id,provider,provider_subject,verified_at) values(390072,'google','google-customer-390072',now());")
    expect((await getTelegramCustomerMetrics(env)).linkedCustomers).toBe(linkedBefore)
    expect(query("set role cashly_runtime; select cashly_identity_api.record_verified_google_email('google-customer-390072','  Amine.Example@Example.COM  '); reset role;",true).status).toBe(0)
    expect(query("select verified_email from public.customer_identities where user_id=390072;").output).toBe('amine.example@example.com')
    expect(query("select has_table_privilege('cashly_runtime','admin_actions_api.customer_email_safe','SELECT')||'|'||has_table_privilege('admin_readonly','admin_actions_api.customer_email_safe','SELECT');").output).toBe('false|true')
    expect(query("set role admin_readonly; select verified_email from admin_actions_api.customer_email_safe where user_id=390072; reset role;").output).toBe('amine.example@example.com')
    for(const search of ['amine.example@example.com','AMINE.EXAMPLE@EXAMPLE.COM','amine']) {
      const result=await listUsers({page:1,limit:25,search},env,true)
      expect(result.items).toEqual(expect.arrayContaining([expect.objectContaining({id:390072,email:'amine.example@example.com'})]))
    }
    expect((await listUsers({page:1,limit:25,search:'no-match@example.com'},env,true)).items).not.toEqual(expect.arrayContaining([expect.objectContaining({id:390072})]))
    expect((await listUsers({page:1,limit:25,search:'%'},env,true)).items).not.toEqual(expect.arrayContaining([expect.objectContaining({id:390072})]))
    expect((await listUsers({page:1,limit:25,search:'amine'},env,false)).items).not.toEqual(expect.arrayContaining([expect.objectContaining({id:390072})]))
    expect((await getUserDetail(390072,env,false))?.email).toBeNull()
    expect((await getUserDetail(390072,env,true))?.email).toBe('amine.example@example.com')
  })
  it('closes a safe customer atomically, revokes sessions, and retains identity and order history',async()=>{
    query(`insert into public.users(id,telegram_user_id,telegram_username,locale) values(390073,'390073','former_name','ar');
      insert into public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at,verified_email)
        values(390073,'telegram','telegram-390073','390073',now(),null),
          (390073,'google','google-390073',null,now(),'close@example.com');
      insert into public.customer_web_sessions(user_id,token_hash,csrf_hash,expires_at)
        values(390073,repeat('a',43),repeat('b',43),now()+interval '1 day');
      insert into public.customer_pending_identities(token_hash,csrf_hash,provider,provider_subject,expires_at,consumed_at,verified_email)
        values(repeat('c',43),repeat('d',43),'google','google-390073',now()+interval '5 minutes',now(),'close@example.com');
      insert into public.withdrawal_drafts(user_id,stage,payout_method,phone_number,pending_destination_data,expires_at)
        values(390073,'destination','mobile_topup','0555000000','{"phoneNumber":"0555000000"}'::jsonb,now()+interval '15 minutes');
      insert into public.cashback_claims(id,order_id,user_id,status)
        values(390073,'CLOSED-HISTORY-390073',390073,'cancelled');`)
    const closure=`set role admin_actions; select admin_actions_api.block_customer_account(390073,'Owner blocked customer','owner-390073','owner@example.test','owner','request-390073','BLOCK',true); reset role;`
    expect(query(closure).output).toBe('blocked')
    expect(query("select account_state||'|'||(account_closed_at is not null)::text from public.users where id=390073;").output).toBe('blocked|true')
    expect(query("select (revoked_at is not null)::text from public.customer_web_sessions where user_id=390073;").output).toBe('true')
    expect(query("select count(*)||'|'||count(*) filter(where verified_email is not null) from public.customer_identities where user_id=390073;").output).toBe('2|1')
    expect(query("select count(*) from public.withdrawal_drafts where user_id=390073;").output).toBe('1')
    expect(query("select count(*) from public.cashback_claims where user_id=390073;").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='customer_account_blocked' and target_reference='390073' and reason='Owner blocked customer';").output).toBe('1')
    expect(query("update public.users set telegram_username='revived' where id=390073;",true).status).not.toBe(0)
    expect(query("update public.customer_identities set verified_email='revived@example.com' where user_id=390073 and provider='google';",true).status).not.toBe(0)
    expect(query("select * from public.resolve_verified_telegram_identity('telegram-390073','390073',null);",true).status).not.toBe(0)
    expect(query(closure).output).toBe('already_blocked')
    expect(query("set role admin_actions; select admin_actions_api.unblock_customer_account(390073,'Owner restored access','owner-390073','owner@example.test','owner','unblock-390073','UNBLOCK'); reset role;").output).toBe('active')
    expect(query("select account_state||'|'||(account_closed_at is null)::text from public.users where id=390073;").output).toBe('active|true')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='customer_account_unblocked' and target_reference='390073';").output).toBe('1')
    expect(query("select revoked_at is not null from public.customer_web_sessions where user_id=390073;").output).toBe('t')
    expect((await getTelegramCustomerMetrics({DATABASE_URL:'local-fixture'})).activeLinkedCustomers).toBeGreaterThanOrEqual(1)
  })
  it('blocks customer closure with unsettled claims and denies runtime and read-only callers',()=>{
    query("insert into public.users(id,locale) values(390074,'en'); insert into public.cashback_claims(id,order_id,user_id,status) values(390074,'OPEN-390074',390074,'pending');")
    const invoke=(role:string,reason:string,confirmation:string,ack:boolean)=>query(`set role ${role}; select admin_actions_api.delete_customer_account_releasing_identity(390074,'${reason}','owner-390074','owner@example.test','owner','request-390074','${confirmation}',${ack}); reset role;`,true)
    expect(invoke('cashly_runtime','valid reason','DELETE',true).status).not.toBe(0)
    expect(invoke('admin_readonly','valid reason','DELETE',true).status).not.toBe(0)
    expect(invoke('admin_actions','  ','DELETE',true).status).not.toBe(0)
    expect(invoke('admin_actions','valid reason','WRONG',true).status).not.toBe(0)
    expect(invoke('admin_actions','valid reason','DELETE',false).status).not.toBe(0)
    expect(invoke('admin_actions','valid reason','DELETE',true).output).toBe('unsettled_claim')
    expect(query("select account_closed_at is null from public.users where id=390074;").output).toBe('t')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='customer_account_deleted_identity_released' and target_reference='390074';").output).toBe('0')
  })
  it('does not close a customer or delete financial rows while a withdrawal is pending',()=>{
    query("insert into public.users(id,locale) values(390075,'en'); insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method) values(390075,390075,'requested',5,'usdt');")
    const result=query("set role admin_actions; select admin_actions_api.delete_customer_account_releasing_identity(390075,'Customer requested deletion','owner-390075','owner@example.test','owner','request-390075','DELETE',true); reset role;")
    expect(result.output).toBe('pending_withdrawal')
    expect(query("select account_closed_at is null from public.users where id=390075;").output).toBe('t')
    expect(query("select count(*) from public.withdrawal_requests where user_id=390075;").output).toBe('1')
  })
  it('releases both linked identities into a new account without moving old financial history',()=>{
    query("insert into public.users(id,telegram_user_id,locale) values(390175,'390175','en'); insert into public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at) values(390175,'google','google-390175',null,now()),(390175,'telegram','telegram-390175','390175',now()); insert into public.cashback_claims(id,order_id,user_id,status) values(390175,'OLD-390175',390175,'cancelled'); insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method) values(390175,390175,'paid',5,'usdt');")
    expect(query("set role admin_actions; select admin_actions_api.block_customer_account(390175,'Owner blocked before deletion','owner-390175','owner@example.test','owner','block-390175','BLOCK',true); reset role;").output).toBe('blocked')
    expect(query("select cashly_identity_api.resolve_identity('google','google-390175',null);").output).toBe('390175')
    expect(query("select cashly_identity_api.resolve_identity('telegram','telegram-390175','390175');").output).toBe('390175')
    const deleted=query("set role admin_actions; select admin_actions_api.delete_customer_account_releasing_identity(390175,'Customer requested deletion','owner-390175','owner@example.test','owner','delete-390175','DELETE',true); reset role;")
    expect(deleted.output).toBe('deleted')
    expect(query("select account_state||'|'||coalesce(telegram_user_id,'null') from public.users where id=390175;").output).toBe('deleted|null')
    expect(query("select count(*) from public.customer_identities where user_id=390175 and released_at is not null and provider_subject is null and provider_user_id is null;").output).toBe('2')
    expect(query("select count(*) from public.cashback_claims where user_id=390175;").output).toBe('1')
    expect(query("select count(*) from public.withdrawal_requests where user_id=390175 and status='paid';").output).toBe('1')
    expect(query("select cashly_identity_api.resolve_identity('google','google-390175',null) is null;").output).toBe('t')
    expect(query("select cashly_identity_api.resolve_identity('telegram','telegram-390175','390175') is null;").output).toBe('t')
    query("insert into public.customer_pending_identities(token_hash,csrf_hash,provider,provider_subject,locale,return_path,expires_at) values(repeat('x',43),repeat('y',43),'google','google-390175','en','/app',now()+interval '5 minutes');")
    query("select setval('public.users_id_seq',(select max(id) from public.users));")
    const fresh=query("set role cashly_runtime; select user_id from cashly_identity_api.create_pending_customer(repeat('x',43),'google'); reset role;").output
    expect(Number(fresh)).not.toBe(390175)
    expect(query(`set role cashly_runtime; select cashly_identity_api.attach_identity(${fresh},'telegram','telegram-390175','390175',null); reset role;`).output).toBe('linked')
    expect(query(`select count(*) from public.cashback_claims where user_id=${fresh};`).output).toBe('0')
    expect(query(`select count(*) from public.withdrawal_requests where user_id=${fresh};`).output).toBe('0')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='customer_account_deleted_identity_released' and target_reference='390175';").output).toBe('1')
    expect(query("set role admin_actions; select admin_actions_api.delete_customer_account_releasing_identity(390175,'Retry deletion','owner-390175','owner@example.test','owner','delete-390175-retry','DELETE',true); reset role;").output).toBe('already_deleted')
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.close_customer_account(integer,text,text,text,text,text,text,boolean)','EXECUTE')::text||'|'||has_function_privilege('admin_actions','admin_actions_api.block_customer_account(integer,text,text,text,text,text,text,boolean)','EXECUTE')::text||'|'||has_function_privilege('admin_actions','admin_actions_api.unblock_customer_account(integer,text,text,text,text,text,text)','EXECUTE')::text||'|'||has_function_privilege('admin_actions','admin_actions_api.delete_customer_account_releasing_identity(integer,text,text,text,text,text,text,boolean)','EXECUTE')::text;").output).toBe('false|true|true|true')
  })
  it('recreates Google-only and Telegram-only deleted identities as separate fresh accounts',()=>{
    query("insert into public.users(id,locale) values(390179,'en'); insert into public.users(id,telegram_user_id,locale) values(390180,'390180','en'); insert into public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at) values(390179,'google','google-390179',null,now()),(390180,'telegram','telegram-390180','390180',now());")
    for (const id of [390179,390180]) {
      expect(query(`set role admin_actions; select admin_actions_api.delete_customer_account_releasing_identity(${id},'Customer requested deletion','owner-${id}','owner@example.test','owner','delete-${id}','DELETE',true); reset role;`).output).toBe('deleted')
    }
    query("insert into public.customer_pending_identities(token_hash,csrf_hash,provider,provider_subject,locale,return_path,expires_at) values(repeat('g',43),repeat('h',43),'google','google-390179','en','/app',now()+interval '5 minutes'); insert into public.customer_pending_identities(token_hash,csrf_hash,provider,provider_subject,provider_user_id,locale,return_path,expires_at) values(repeat('t',43),repeat('u',43),'telegram','telegram-390180','390180','en','/app',now()+interval '5 minutes'); select setval('public.users_id_seq',(select max(id) from public.users));")
    const googleFresh=Number(query("set role cashly_runtime; select user_id from cashly_identity_api.create_pending_customer(repeat('g',43),'google'); reset role;").output)
    const telegramFresh=Number(query("set role cashly_runtime; select user_id from cashly_identity_api.create_pending_customer(repeat('t',43),'telegram'); reset role;").output)
    expect(googleFresh).not.toBe(390179)
    expect(telegramFresh).not.toBe(390180)
    expect(googleFresh).not.toBe(telegramFresh)
    expect(query(`select account_state||'|'||(telegram_user_id is null)::text from public.users where id=${googleFresh};`).output).toBe('active|true')
    expect(query(`select account_state||'|'||telegram_user_id from public.users where id=${telegramFresh};`).output).toBe('active|390180')
    expect(query(`select count(*) from public.cashback_claims where user_id in (${googleFresh},${telegramFresh});`).output).toBe('0')
    expect(query(`select count(*) from public.withdrawal_requests where user_id in (${googleFresh},${telegramFresh});`).output).toBe('0')
  })
  it('recreates a true-deleted Telegram account through the bot insert and identity attachment path',async()=>{
    query("insert into public.users(id,telegram_user_id,telegram_username,locale) values(390181,'390181','prior','ar'); insert into public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at) values(390181,'telegram','oidc-390181','390181',now()); insert into public.cashback_claims(id,order_id,user_id,status) values(390181,'OLD-390181',390181,'cancelled'); insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method) values(390181,390181,'paid',5,'usdt');")
    expect(query("set role admin_actions; select admin_actions_api.delete_customer_account_releasing_identity(390181,'Owner test deletion','owner-390181','owner@example.test','owner','delete-390181','DELETE',true); reset role;").output).toBe('deleted')
    expect(query("select account_state||'|'||(telegram_user_id is null)::text from public.users where id=390181;").output).toBe('deleted|true')
    expect(query("select (provider_user_id is null)::text||'|'||(historical_provider_user_id='390181')::text from public.customer_identities where user_id=390181 and provider='telegram';").output).toBe('true|true')
    query("select setval('public.users_id_seq',(select max(id) from public.users));")
    databaseOverride.current = runtimeProxyDatabase()
    const controls=vi.spyOn(featureControls,'checkFeatureControl').mockImplementation(async featureId => ({
      featureId, enabled:true, effectiveSource:'authoritative', disabledUntil:null,
      masterOverride:false, emergencyOverride:null,
    }))
    try {
      const env={ DATABASE_URL:'disposable' }
      expect(await findTelegramUser(390181, env)).toBeNull()
      expect(await findBlockedTelegramUser(390181, env)).toBeNull()
      const bot={ sendMessage:vi.fn().mockResolvedValue({}), getChatMember:vi.fn().mockResolvedValue({status:'member'}),
        answerCallbackQuery:vi.fn().mockResolvedValue(true) }
      const update={ update_id:1, message:{ message_id:1, chat:{id:390181,type:'private'},
        from:{id:390181,username:'new'},text:'/start' } }
      const { handleTelegramUpdate } = await import('../../src/telegram/' + 'handler')
      const started=await handleTelegramUpdate(update as never,env,bot as never)
      expect(started.responseType).toBe('country_onboarding')
      expect(bot.sendMessage.mock.calls[0]?.[1]).toContain('مرحباً بك في Cashly')
      expect(bot.sendMessage.mock.calls[1]?.[1]).toContain('7️⃣')
      expect(JSON.stringify(bot.sendMessage.mock.calls.at(-1)?.[2])).toContain('country:set:DZ')
      expect(JSON.stringify(bot.sendMessage.mock.calls)).not.toContain('identity:link:google')
      const fresh = await findTelegramUser(390181,env)
      expect(fresh).not.toBeNull()
      if (!fresh) throw new Error('Expected recreated Telegram customer.')
      expect(fresh.id).not.toBe(390181)
      expect(fresh.telegramUserId).toBe('390181')
      const again=await handleTelegramUpdate(update as never,env,bot as never)
      expect(again.responseType).toBe('country_onboarding')
      expect((await findTelegramUser(390181,env))?.id).toBe(fresh.id)
      expect(query("select user_id from public.customer_identities where provider='telegram' and provider_user_id='390181';").output).toBe(String(fresh.id))
      expect(query("select count(*) from public.customer_identities where user_id=390181 and released_at is not null;").output).toBe('1')
      expect(query("select count(*) from public.cashback_claims where user_id=390181;").output).toBe('1')
      expect(query("select count(*) from public.withdrawal_requests where user_id=390181;").output).toBe('1')
      expect(query(`select count(*) from public.cashback_claims where user_id=${fresh.id};`).output).toBe('0')
      expect(query(`select count(*) from public.withdrawal_requests where user_id=${fresh.id};`).output).toBe('0')
      expect(query("set role cashly_runtime; select cashly_identity_api.resolve_identity('telegram','oidc-390181','390181'); reset role;").output).toBe(String(fresh.id))
    } finally { controls.mockRestore(); databaseOverride.current = null }
  })
  it('distinguishes unknown, active, blocked, and unblocked Telegram identities in the real service',async()=>{
    query("select setval('public.users_id_seq',(select max(id) from public.users));")
    databaseOverride.current = runtimeProxyDatabase()
    try {
      const env={ DATABASE_URL: 'disposable' }
      expect(await findTelegramUser(390182,env)).toBeNull()
      const created=await findOrCreateTelegramUser({ id:390182 },env)
      expect(created.telegramUserId).toBe('390182')
      expect((await findOrCreateTelegramUser({ id:390182,username:'later' },env)).id).toBe(created.id)
      expect(query(`set role admin_actions; select admin_actions_api.block_customer_account(${created.id},'Owner test block','owner-390182','owner@example.test','owner','block-390182','BLOCK',true); reset role;`).output).toBe('blocked')
      expect(await findTelegramUser(390182,env)).toBeNull()
      expect((await findBlockedTelegramUser(390182,env))?.id).toBe(created.id)
      await expect(findOrCreateTelegramUser({ id:390182,username:'later' },env)).rejects.toThrow('Customer account is closed.')
      expect(query(`set role admin_actions; select admin_actions_api.unblock_customer_account(${created.id},'Owner test unblock','owner-390182','owner@example.test','owner','unblock-390182','UNBLOCK'); reset role;`).output).toBe('active')
      expect((await findOrCreateTelegramUser({ id:390182,username:'later' },env)).id).toBe(created.id)
    } finally { databaseOverride.current = null }
  })
  it('blocks account deletion for available and reserved cashback even when the claim is not pending',()=>{
    query("insert into public.users(id,locale) values(390176,'en'),(390177,'en'); insert into public.cashback_claims(id,order_id,user_id,status) values(390176,'FINANCIAL-390176',390176,'cancelled'),(390177,'FINANCIAL-390177',390177,'cancelled'); insert into public.affiliate_orders(sub_order_id,order_id,order_status) values('ITEM-390176','FINANCIAL-390176','Completed'),('ITEM-390177','FINANCIAL-390177','Completed'); insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,cashback_amount) values(390176,390176,'ITEM-390176','available',3000,'USD',5.00),(390177,390177,'ITEM-390177','reserved_for_withdrawal',3000,'USD',5.00);")
    for(const id of [390176,390177]) {
      const result=query(`set role admin_actions; select admin_actions_api.delete_customer_account_releasing_identity(${id},'Owner requested deletion','owner-${id}','owner@example.test','owner','delete-${id}','DELETE',true); reset role;`)
      expect(result.output).toBe('unsettled_cashback')
      expect(query(`select account_state from public.users where id=${id};`).output).toBe('active')
    }
  })
  it('deletes only an untouched claim, records an audit, and refuses processed or money-bearing orders', () => {
    query("insert into public.users(id,locale) values(390076,'en'); insert into public.cashback_claims(id,order_id,user_id,status) values(390076,'900000000000390076',390076,'awaiting_order'),(390077,'900000000000390077',390076,'awaiting_order'),(390078,'900000000000390078',390076,'pending'),(390079,'900000000000390079',390076,'awaiting_order');")
    const remove = (orderId: string, reason = 'Mistaken test order', confirmation = 'DELETE', role = 'admin_actions', acknowledged = true) =>
      query(`set role ${role}; select admin_actions_api.delete_unprocessed_order('${orderId}','${reason}','owner-390076','owner@example.test','owner','request-${orderId}','${confirmation}',${acknowledged}); reset role;`, true)
    expect(remove('900000000000390076', '  ').status).not.toBe(0)
    expect(remove('900000000000390076', 'Mistaken test order', 'WRONG').status).not.toBe(0)
    expect(remove('900000000000390076', 'Mistaken test order', 'DELETE', 'admin_actions', false).status).not.toBe(0)
    expect(remove('900000000000390076', 'Mistaken test order', 'DELETE', 'admin_readonly').status).not.toBe(0)
    expect(remove('900000000000390076', 'Mistaken test order', 'DELETE', 'cashly_runtime').status).not.toBe(0)
    expect(query("set role admin_actions; select admin_actions_api.delete_unprocessed_order('900000000000390076','Mistaken test order','owner-390076',null,null,'request-null-role','DELETE',true); reset role;", true).status).not.toBe(0)
    expect(remove('900000000000390078').output).toBe('processed_order')
    query("insert into public.affiliate_orders(sub_order_id,order_id,order_status) values('SYNTHETIC-390077','900000000000390077','Payment Completed'); insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps) values(390077,390077,'SYNTHETIC-390077','pending',3000);")
    expect(remove('900000000000390077').output).toBe('history_present')
    query("insert into order_reconciliation_api.order_reconciliation_events(parent_order_id,source,observed_at,outcome,provider_order_count,changed_order_count,items_created,items_settled,items_cancelled,items_reversed) values('900000000000390079','scheduled',now(),'stale',0,0,0,0,0,0);")
    expect(remove('900000000000390079').output).toBe('history_present')
    expect(remove('900000000000390076').output).toBe('deleted')
    expect(remove('900000000000390076').output).toBe('not_found')
    expect(query("select count(*) from public.cashback_claims where order_id='900000000000390076';").output).toBe('0')
    expect(query("select count(*) from public.cashback_claims where order_id in ('900000000000390077','900000000000390078','900000000000390079');").output).toBe('3')
    expect(query("select count(*) from public.cashback_items where claim_id=390077;").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where action_type='unprocessed_order_deleted' and target_reference='900000000000390076' and reason='Mistaken test order' and before_state='awaiting_order';").output).toBe('1')
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.delete_unprocessed_order(text,text,text,text,text,text,text,boolean)','EXECUTE')||'|'||has_function_privilege('admin_readonly','admin_actions_api.delete_unprocessed_order(text,text,text,text,text,text,text,boolean)','EXECUTE')||'|'||has_function_privilege('cashly_runtime','admin_actions_api.delete_unprocessed_order(text,text,text,text,text,text,text,boolean)','EXECUTE');").output).toBe('true|false|false')
  })
  it('enforces the seeded $5 withdrawal threshold and reserves only available funds', () => {
    expect(query("select numeric_value::text from admin_actions_api.business_setting_versions where setting_code='minimum_withdrawal_usd' and effective_to is null;").output).toBe('5.000000')
    query("insert into public.users(id,locale) values(390080,'en'),(390081,'en'); insert into public.cashback_claims(id,order_id,user_id,status) values(390080,'SYNTHETIC-MIN-390080',390080,'pending'),(390081,'SYNTHETIC-MIN-390081',390081,'pending'); insert into public.affiliate_orders(sub_order_id,order_id,order_status) values('SYNTHETIC-MIN-ITEM-390080','SYNTHETIC-MIN-390080','Completed'),('SYNTHETIC-MIN-ITEM-390081','SYNTHETIC-MIN-390081','Completed'); insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,cashback_amount) values(390080,390080,'SYNTHETIC-MIN-ITEM-390080','available',3000,'USD',4.99),(390081,390081,'SYNTHETIC-MIN-ITEM-390081','available',3000,'USD',5.01);")
    const minimumVersion = query("select version_id from admin_actions_api.business_setting_current_safe where setting_code='minimum_withdrawal_usd';").output
    const reserve = (userId: number) => query(`set role cashly_runtime; select status||'|'||requested_amount_usd::text||'|'||item_count::text from cashly_runtime_api.create_withdrawal_request(${userId},null,'{"payoutMethod":"usdt_wallet","walletAddress":"SYNTHETIC-NOT-A-WALLET","walletNetwork":"TRC20","phoneNumber":null,"mobileOperator":null}'::jsonb,null,null,${minimumVersion}); reset role;`).output
    expect(reserve(390080)).toBe('')
    expect(query("select state from public.cashback_items where id=390080;").output).toBe('available')
    query("update public.cashback_items set cashback_amount=5.00 where id=390080;")
    expect(reserve(390080)).toBe('requested|5.00|1')
    expect(reserve(390081)).toBe('requested|5.01|1')
    expect(query("select count(*) from public.cashback_items where id in (390080,390081) and state='reserved_for_withdrawal';").output).toBe('2')
    expect(reserve(390080)).toBe('')
  })
  it('reads the bounded Operations dashboard model from isolated PostgreSQL',async()=>{
    const overview=await getOperationsOverview({DATABASE_URL:'local-fixture'})
    expect(overview.health.database).toBe('healthy')
    expect(overview.jobs).toHaveLength(3)
    expect(overview.facts.manuallyResyncedOrders24h).toBeGreaterThanOrEqual(0)
    expect(overview.jobs.find(job=>job.jobType==='payment_discovery')?.resultCounts).toEqual({
      ordersFetched:3,ordersUpserted:2,cashbackCreated:1,cashbackSettled:1,cashbackCancelled:0,cashbackReversed:0,
    })
  })
  it('reads the Phase 18 live exception queue without mutating domain state',async()=>{
    const before=query("select count(*)::text||'|'||(select count(*) from public.cashback_items)::text||'|'||(select count(*) from public.withdrawal_requests)::text from order_reconciliation_api.order_financial_reconciliation_conflicts;").output
    const result=await getExceptions({page:1,limit:100},{financial:true,operations:true,support:true},{
      DATABASE_URL:'local-fixture',FINANCIAL_RECONCILIATION_STALE_HOURS:'72',
      MAIN_WORKER:{getSupportExceptionEvidence:async()=>[]},
    })
    expect(result.items.every(item=>['urgent','attention','info'].includes(item.severity))).toBe(true)
    expect(result.items.every(item=>item.amount===null||typeof item.amount==='string')).toBe(true)
    expect(query("select count(*)::text||'|'||(select count(*) from public.cashback_items)::text||'|'||(select count(*) from public.withdrawal_requests)::text from order_reconciliation_api.order_financial_reconciliation_conflicts;").output).toBe(before)
  })
  it('loads the Funding list with all optional filters absent',async()=>{
    const result=await listFunding({page:1,limit:25},{DATABASE_URL:'local-fixture'})
    expect(result.items.every(item=>['draft','confirmed','cancelled'].includes(item.status))).toBe(true)
    expect(result.total).toBe(result.items.length)
    expect(result.metrics.eligibleByCurrency).toEqual([])
  })
  it('binds every Funding optional filter safely, alone and in combination',async()=>{
    const filters = [
      {status:'draft'},
      {currency:'USD'},
      {createdFrom:'2020-01-01'},
      {createdTo:'2030-01-01'},
      {confirmedFrom:'2020-01-01',confirmedTo:'2030-01-01'},
      {stale:true},
      {readiness:'ready' as const},
      {readiness:'blocked' as const},
      {readiness:'stale' as const},
      {status:'draft',currency:'USD',createdFrom:'2020-01-01',createdTo:'2030-01-01',stale:false,readiness:'ready' as const},
      {status:'confirmed',currency:'USD',confirmedFrom:'2020-01-01',confirmedTo:'2030-01-01'},
    ]
    for(const filter of filters){
      const result=await listFunding({page:1,limit:25,...filter},{DATABASE_URL:'local-fixture'})
      expect(result.page).toBe(1)
      expect(result.limit).toBe(25)
      expect(result.total).toBeGreaterThanOrEqual(0)
    }
  }, 30000)
  it('reads exact low-data business analytics and the seeded expense catalog',async()=>{
    const period={preset:'30d' as const,start:'2026-09-01T00:00:00.000Z',end:'2026-10-01T00:00:00.000Z',previousStart:'2026-08-02T00:00:00.000Z',previousEnd:'2026-09-01T00:00:00.000Z',granularity:'day' as const,timezone:'UTC' as const}
    const analytics=await getBusinessAnalytics(period,{DATABASE_URL:'local-fixture'})
    expect(analytics.accountingBasis.realizedAffiliateCashAvailable).toBe(false)
    expect(analytics.accountingBasis.realizedCashMessage).toContain('unavailable')
    expect(analytics.kpis.operatingExpenses.value).toBe('0')
    expect(analytics.revenueSeries).toHaveLength(30)
    expect(analytics.withdrawals.methods).toEqual([])
    const categories=await listExpenseCategories({DATABASE_URL:'local-fixture'})
    expect(categories.items.map(item=>item.code)).toEqual(expect.arrayContaining(['infrastructure','marketing','payout_fees']))
    const ledger=await listExpenses({page:1,limit:25},{DATABASE_URL:'local-fixture'})
    expect(ledger.total).toBe(0)
  })
  it('computes canonical per-currency Treasury liabilities without reducing reserved value for a partially paid split plan',async()=>{
    query(`begin; delete from admin_actions_api.withdrawal_allocation_payouts; delete from admin_actions_api.withdrawal_allocation_supersessions;
      delete from public.withdrawal_request_items; delete from public.withdrawal_payout_allocations; delete from public.withdrawal_payouts; delete from public.withdrawal_requests;
      delete from public.funding_batch_items; delete from public.funding_batches; delete from public.cashback_items; delete from public.cashback_claims; delete from public.affiliate_orders; delete from public.users;
      insert into public.users(id,telegram_user_id) values(16001,'TREASURY-FIXTURE');
      insert into public.cashback_claims(id,order_id,user_id,status) values(16001,'TREASURY-ORDER',16001,'pending');
      insert into public.affiliate_orders(sub_order_id,order_id,order_status,settled_currency,estimated_paid_commission,estimated_finished_commission) values
        ('T-PENDING','TREASURY-ORDER','Payment Completed','USD',10,null),('T-SETTLED','TREASURY-ORDER','Completed Settlement','USD',10,10),
        ('T-AVAILABLE','TREASURY-ORDER','Completed Settlement','USD',20,20),('T-RESERVED','TREASURY-ORDER','Completed Settlement','USD',30,30),
        ('T-PAID','TREASURY-ORDER','Completed Settlement','USD',40,40),('T-CANCELLED','TREASURY-ORDER','Invalid','USD',50,50),('T-REVERSED','TREASURY-ORDER','Invalid','USD',60,60);
      insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,source_commission,commission_basis_field,cashback_amount,settled_at,funded_at,paid_at,cancelled_at,reversed_at) values
        (16001,16001,'T-PENDING','pending',2500,null,null,null,null,null,null,null,null,null),
        (16002,16001,'T-SETTLED','settled_waiting_withdrawal',3000,'USD',10,'estimated_finished_commission',3,'2026-09-10',null,null,null,null),
        (16003,16001,'T-AVAILABLE','available',3000,'USD',20,'estimated_finished_commission',6,'2026-09-11','2026-09-12',null,null,null),
        (16004,16001,'T-RESERVED','reserved_for_withdrawal',3000,'USD',30,'estimated_finished_commission',9,'2026-09-13','2026-09-14',null,null,null),
        (16005,16001,'T-PAID','paid',3000,'USD',40,'estimated_finished_commission',12,'2026-09-15','2026-09-16','2026-09-17',null,null),
        (16006,16001,'T-CANCELLED','cancelled',3000,'USD',50,'estimated_finished_commission',15,'2026-09-18',null,null,'2026-09-19',null),
        (16007,16001,'T-REVERSED','reversed',3000,'USD',60,'estimated_finished_commission',18,'2026-09-20',null,null,null,'2026-09-21');
      insert into public.withdrawal_requests(id,user_id,status,allocation_model,requested_amount_usd,payout_method,requested_at,processing_at) values(16001,16001,'processing','split',9,'allocations','2026-09-20','2026-09-20');
      insert into public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd) values(16001,16004,9);
      insert into public.withdrawal_payout_allocations(id,withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,destination_data,amount_usd,state,processing_at,paid_at)
        values(16001,16001,(select id from withdrawal_payment_methods where code='usdt_wallet'),'usdt_wallet','USDT','USDT','usdt_wallet','{"walletAddress":"SYNTHETIC-NOT-A-WALLET","walletNetwork":"TRC20"}',9,'paid','2026-09-20','2026-09-21'); commit;`)
    const period={preset:'30d' as const,start:'2026-09-01T00:00:00.000Z',end:'2026-10-01T00:00:00.000Z',previousStart:'2026-08-02T00:00:00.000Z',previousEnd:'2026-09-01T00:00:00.000Z',granularity:'day' as const,timezone:'UTC' as const}
    const treasury=await getTreasury({period,currency:'USD'},{DATABASE_URL:'local-fixture'})
    expect(treasury.snapshot[0]).toMatchObject({settledWaitingFunding:'3',availableLiability:'6',reservedLiability:'9',fundedPayableLiability:'15',totalEarnedOutstandingLiability:'18',paidHistorical:'12'})
    expect(treasury.snapshot[0].estimatedAliExpressCommission).toMatch(/^10(?:\.0+)?$/)
    expect(treasury.snapshot[0].estimatedCustomerCashback).toMatch(/^2\.5(?:0+)?$/)
    expect(treasury.snapshot[0].estimatedCashlyGrossShare).toMatch(/^7\.5(?:0+)?$/)
    expect(treasury.operations.paidLegsAwaitingParent).toBe(1)
    expect(treasury.periodFlows[0]).toMatchObject({grossProviderCommission:'100',customerCashbackCost:'30',cashlyGrossShare:'70'})
    const analytics=await getBusinessAnalytics(period,{DATABASE_URL:'local-fixture'})
    expect(analytics.kpis.settledCommission.value).toBe(treasury.periodFlows[0].grossProviderCommission)
    expect(analytics.kpis.customerCashback.value).toBe(treasury.periodFlows[0].customerCashbackCost)
    expect(analytics.kpis.grossMargin.value).toBe(treasury.periodFlows[0].cashlyGrossShare)
  })
  it('executes Phase 24 canonical trend and parent-withdrawal readers against migrated PostgreSQL',async()=>{
    query(`update public.users set created_at='2026-09-10T00:00:00Z' where id=1;
      update public.cashback_items set source_commission=10,settled_at='2026-09-15T00:00:00Z' where id=1;
      update public.cashback_items set source_commission=8,source_currency='EUR',settled_at='2026-09-16T00:00:00Z' where id=2;
      update public.withdrawal_requests set requested_at='2026-09-17T00:00:00Z' where id=1;`)
    const start='2026-09-01T00:00:00.000Z',end='2026-10-01T00:00:00.000Z',env={DATABASE_URL:'local-fixture'}
    const economics=await getCanonicalTreasuryPeriodEconomics(start,end,env)
    expect(economics.map(row=>row.currency)).toEqual(['EUR','USD'])
    expect(economics.find(row=>row.currency==='USD')).toMatchObject({grossProviderCommission:'10',customerCashbackCost:'3.1250001',cashlyGrossShare:'6.8749999'})
    const economicsTrend=await getCanonicalSettledEconomicsTrend(start,end,'day','USD',env)
    expect(economicsTrend.find(row=>row.bucket.startsWith('2026-09-15'))).toMatchObject({currency:'USD',grossProviderCommission:'10',customerCashbackCost:'3.1250001',cashlyGrossShare:'6.8749999'})
    expect(economicsTrend.every(row=>row.currency==='USD')).toBe(true)
    const withdrawal=await getCanonicalWithdrawalExecutiveSummary(start,end,'2026-10-01T00:00:00.000Z',env)
    expect(withdrawal).toMatchObject({requestedCount:1,requestedUsd:'5.1250003',paidCount:0,payoutDurationSampleCount:0,medianPayoutSeconds:null})
    const withdrawalTrend=await getCanonicalWithdrawalFlowTrend(start,end,'day',env)
    expect(withdrawalTrend.find(row=>row.bucket.startsWith('2026-09-17'))).toMatchObject({requestedUsd:'5.1250003',paidUsd:'0'})
    const customers=await getChannelFunnelExecutiveTrend(start,end,'day',env)
    expect(customers.find(row=>row.bucket.startsWith('2026-09-10'))).toMatchObject({newCustomers:1,paidCustomers:0})
    expect(await getChannelFunnelPaidCustomers(start,end,env)).toBe(0)
  },30000)
  it('creates, replays, corrects, voids, and aggregates expenses without destructive history',async()=>{
    const infrastructure=query("select id from admin_actions_api.expense_categories where code='infrastructure';").output
    const create=(key:string,name:string,amount:string,currency='USD',reporting=amount,rate='null',conversionDate='null',conversionNote='null')=>`set role admin_actions; select result_code||'|'||coalesce(expense_id::text,'') from admin_actions_api.create_business_expense(
      '${name}',${infrastructure},'${amount}'::numeric,'${currency}','${reporting}'::numeric,${rate},${conversionDate},${conversionNote},
      '2026-09-15T00:00:00Z'::timestamptz,null,null,'variable','monthly','Synthetic Vendor',null,null,null,null,
      'Isolated fixture only','expense-finance-subject','finance@example.invalid','finance','expense-request-${key}','${key}',
      'Record isolated integration fixture',true); reset role;`
    const first=query(create('expense-create-key-0001','Cloudflare','12.34')).output
    expect(first).toMatch(/^created\|\d+$/)
    const firstId=first.split('|')[1]
    expect(query(create('expense-create-key-0001','Cloudflare','12.34')).output).toBe(`duplicate|${firstId}`)
    const corrected=query(`set role admin_actions; select result_code||'|'||expense_id::text from admin_actions_api.correct_business_expense(
      ${firstId},'Cloudflare corrected',${infrastructure},'13.00','USD','13.00',null,null,null,'2026-09-15T00:00:00Z',null,null,
      'variable','monthly','Synthetic Vendor',null,null,null,null,'Corrected isolated fixture','expense-finance-subject','finance@example.invalid','finance',
      'expense-correct-request','expense-correct-key-001','Correct exact invoice amount',true); reset role;`).output
    expect(corrected).toMatch(/^corrected\|\d+$/)
    expect(query(`select status from admin_actions_api.business_expenses where id=${firstId};`).output).toBe('superseded')

    const foreign=query(create('expense-create-key-0002','DZD service','2700','DZD','10','0.003703703704','\'2026-09-15\'::date','\'Manual invoice conversion\'')).output
    expect(foreign).toMatch(/^created\|\d+$/)
    const foreignId=foreign.split('|')[1]
    expect(query(`set role admin_actions; select result_code from admin_actions_api.void_business_expense(${foreignId},'expense-finance-subject','finance@example.invalid','finance','expense-void-request','expense-void-key-0001','Duplicate isolated invoice',true); reset role;`).output).toBe('voided')

    const concurrent=create('expense-create-key-0003','Neon','5.00')
    const results=await Promise.all([concurrentQuery(concurrent),concurrentQuery(concurrent)])
    expect(results.sort()).toEqual(expect.arrayContaining([expect.stringMatching(/^created\|\d+$/),expect.stringMatching(/^duplicate\|\d+$/)]))
    expect(query("select count(*) from admin_actions_api.business_expenses where idempotency_key='expense-create-key-0003';").output).toBe('1')

    const period={preset:'30d' as const,start:'2026-09-01T00:00:00.000Z',end:'2026-10-01T00:00:00.000Z',previousStart:'2026-08-02T00:00:00.000Z',previousEnd:'2026-09-01T00:00:00.000Z',granularity:'day' as const,timezone:'UTC' as const}
    const analytics=await getBusinessAnalytics(period,{DATABASE_URL:'local-fixture'})
    expect(analytics.kpis.operatingExpenses.value).toBe('18.000000')
    const ledger=await listExpenses({page:1,limit:25},{DATABASE_URL:'local-fixture'})
    expect(ledger.items.filter(item=>item.status==='active')).toHaveLength(2)
    expect(query("select count(*) from admin_actions_api.business_expenses where status in ('voided','superseded');").output).toBe('2')
    expect(query("select has_table_privilege('admin_actions','admin_actions_api.business_expenses','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('admin_readonly','admin_actions_api.business_expenses','INSERT,UPDATE,DELETE')||'|'||has_function_privilege('public','admin_actions_api.void_business_expense(integer,text,text,text,text,text,text,boolean)','EXECUTE');").output).toBe('false|false|false')

    const raced=query(create('expense-create-key-0004','Race fixture','1.00')).output
    const racedId=raced.split('|')[1]
    const raceVoid=`set role admin_actions; select result_code from admin_actions_api.void_business_expense(${racedId},'expense-finance-subject','finance@example.invalid','finance','expense-race-void','expense-race-void-0001','Concurrent correction race',true); reset role;`
    const raceCorrect=`set role admin_actions; select result_code from admin_actions_api.correct_business_expense(
      ${racedId},'Race fixture corrected',${infrastructure},'1.25','USD','1.25',null,null,null,'2026-09-15T00:00:00Z',null,null,
      'variable','none','Synthetic Vendor',null,null,null,null,'Corrected race fixture','expense-finance-subject','finance@example.invalid','finance',
      'expense-race-correct','expense-race-correct-01','Concurrent void race',true); reset role;`
    const raceResults=await Promise.all([concurrentQuery(raceVoid),concurrentQuery(raceCorrect)])
    expect(raceResults.filter(result=>result==='voided'||result==='corrected')).toHaveLength(1)
    expect(raceResults.filter(result=>result==='conflict')).toHaveLength(1)
    expect(query(`select count(*) from admin_actions_api.business_expenses where id=${racedId} and status='active';`).output).toBe('0')

    const categoryUpdatedAt=query(`select updated_at from admin_actions_api.expense_categories where id=${infrastructure};`).output
    const disable=`set role admin_actions; select result_code from admin_actions_api.update_expense_category(${infrastructure},'Infrastructure',false,'${categoryUpdatedAt}'::timestamptz,'expense-finance-subject','finance@example.invalid','finance','category-disable-race','category-disable-race-01','Disable isolated category',true); reset role;`
    const createDuringDisable=create('expense-create-key-0005','Disable race','2.00')
    const categoryRace=await Promise.all([concurrentQuery(disable),concurrentQuery(createDuringDisable)])
    expect(categoryRace[0]).toBe('updated')
    expect(categoryRace[1]).toMatch(/^(?:created\|\d+|category_unavailable\|)$/)
    expect(query(`select enabled from admin_actions_api.expense_categories where id=${infrastructure};`).output).toBe('f')
    expect(query(create('expense-create-key-0006','Blocked after disable','2.00')).output).toBe('category_unavailable|')
  })
  it('keeps support tickets durable, isolated, and financially powerless',()=>{
    query("delete from public.support_delivery_outbox; delete from public.support_ticket_messages; delete from public.support_drafts; delete from public.support_tickets; insert into public.users(id,telegram_user_id,locale) values(2001,'SUPPORT-CUSTOMER-ONE','ar'),(2002,'SUPPORT-CUSTOMER-TWO','fr') on conflict (id) do nothing;")
    const financialBefore=query("select (select count(*) from public.cashback_items)::text||'|'||(select count(*) from public.withdrawal_requests)::text||'|'||(select count(*) from public.funding_batches)::text;").output
    query("insert into public.support_tickets(id,user_id,category,status,locale,topic_thread_id,topic_state) values(1042,2001,'order','waiting_staff','ar',501,'ready'),(1043,2002,'cashback','waiting_staff','fr',502,'ready');")
    query("insert into public.support_ticket_messages(ticket_id,direction,source_message_id,body) values(1042,'customer_to_staff',81,'Customer one fixture'),(1043,'customer_to_staff',81,'Customer two fixture'),(1042,'staff_to_customer',92,'Staff reply fixture');")
    expect(query("select count(*) from public.support_ticket_messages where ticket_id=1042;").output).toBe('2')
    expect(query("select count(*) from public.support_ticket_messages where ticket_id=1043;").output).toBe('1')
    expect(query("insert into public.support_ticket_messages(ticket_id,direction,source_message_id,body) values(1042,'customer_to_staff',81,'duplicate');",true).status).not.toBe(0)
    expect(query("insert into public.support_tickets(user_id,category,status,locale) values(2001,'other','open','ar');",true).status).not.toBe(0)
    query("update public.support_tickets set status='closed',closed_at=now() where id=1042; insert into public.support_tickets(user_id,category,status,locale) values(2001,'other','waiting_staff','ar');")
    expect(query("select count(*) from public.support_tickets where user_id=2001;").output).toBe('2')
    expect(query("select (select count(*) from public.cashback_items)::text||'|'||(select count(*) from public.withdrawal_requests)::text||'|'||(select count(*) from public.funding_batches)::text;").output).toBe(financialBefore)
    expect(query("select has_table_privilege('admin_action_executor','public.public_activity_outbox','SELECT')::text||'|'||has_column_privilege('admin_action_executor','public.public_activity_outbox','source_reference','SELECT')::text||'|'||has_table_privilege('admin_action_executor','public.public_activity_outbox','INSERT')::text||'|'||has_table_privilege('admin_action_executor','public.public_activity_outbox','UPDATE,DELETE')::text||'|'||has_table_privilege('public','public.public_activity_outbox','SELECT,INSERT,UPDATE,DELETE')::text;").output).toBe('false|true|true|false|false')
  })
  it('applies 0058 as a narrow unified Admin and Telegram support boundary',()=>{
    query("delete from public.support_delivery_outbox; delete from public.support_ticket_messages; delete from public.support_drafts; delete from public.support_tickets; delete from admin_actions_api.admin_action_audit where action_type like 'support_%'; delete from admin_actions_api.admin_action_idempotency where action_type like 'support_%'; insert into public.users(id,telegram_user_id,locale) values(2058,'9205801','en') on conflict(id) do update set telegram_user_id=excluded.telegram_user_id;")
    query("insert into public.support_tickets(id,user_id,web_reference,category,status,locale,topic_thread_id,topic_state) values(1058,2058,'10000000-0000-4000-8000-000000000058','order','waiting_staff','en',558,'ready'); insert into public.support_ticket_messages(ticket_id,direction,source_reference,body) values(1058,'customer_to_staff','web:fixture-message-0058','Customer web fixture');")
    expect(query("select pg_get_userbyid(proowner)||'|'||prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='admin_actions_api.reply_support_ticket(uuid,text,text,text,text,text,text)'::regprocedure;").output).toBe('admin_action_executor|true|search_path=pg_catalog, admin_actions_api')
    expect(query("select has_function_privilege('admin_readonly','admin_actions_api.list_support_tickets(text,text,integer,integer)','EXECUTE')||'|'||has_function_privilege('admin_actions','admin_actions_api.reply_support_ticket(uuid,text,text,text,text,text,text)','EXECUTE')||'|'||has_function_privilege('cashly_runtime','cashly_runtime_api.reply_support_ticket_from_telegram(integer,integer,text,text)','EXECUTE');").output).toBe('true|true|true')
    expect(query("select has_table_privilege('admin_readonly','public.support_ticket_messages','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('admin_actions','public.support_ticket_messages','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('cashly_runtime','admin_actions_api.admin_action_audit','INSERT');").output).toBe('false|false|false')
    expect(query("set role admin_readonly; select result_code from admin_actions_api.reply_support_ticket('10000000-0000-4000-8000-000000000058','unauthorized','reader','reader@example.invalid','support','request-reader','support-reader-key-0058'); reset role;",true).status).not.toBe(0)
    expect(query("set role admin_readonly; select source_surface||'|'||body from admin_actions_api.list_support_ticket_messages('10000000-0000-4000-8000-000000000058',0,200); reset role;").output).toBe('customer_web|Customer web fixture')
    const reply="set role admin_actions; select result_code||'|'||resulting_status||'|'||message_sequence::text from admin_actions_api.reply_support_ticket('10000000-0000-4000-8000-000000000058','Canonical Admin reply','support-subject','support@example.invalid','support','support-request-0058','support-reply-key-0058'); reset role;"
    expect(query(reply).output.split(/\r?\n/)[0]).toMatch(/^replied\|waiting_customer\|\d+$/)
    expect(query(reply).output.split(/\r?\n/)[0]).toMatch(/^duplicate\|waiting_customer\|\d+$/)
    expect(query("select count(*)||'|'||count(*) filter(where action_type='support_admin_reply') from public.support_ticket_messages m cross join admin_actions_api.admin_action_audit a where m.ticket_id=1058 and m.direction='staff_to_customer';").output).toBe('1|1')
    expect(query("set role cashly_runtime; select result_code from cashly_runtime_api.reply_support_ticket_from_telegram(558,9058,'Canonical Telegram reply','telegram:70000'); reset role;").output.split(/\r?\n/)[0]).toBe('replied')
    expect(query("set role cashly_runtime; select result_code from cashly_runtime_api.reply_support_ticket_from_telegram(558,9058,'Canonical Telegram reply','telegram:70000'); reset role;").output.split(/\r?\n/)[0]).toBe('duplicate')
    expect(query("select status||'|'||(select count(*) from public.support_ticket_messages where ticket_id=1058 and direction='staff_to_customer')::text from public.support_tickets where id=1058;").output).toBe('waiting_customer|2')
    expect(query("set role admin_readonly; select string_agg(source_surface,',' order by sequence) from admin_actions_api.list_support_ticket_messages('10000000-0000-4000-8000-000000000058',0,200); reset role;").output).toBe('customer_web,admin_web,admin_telegram')
    expect(query("set role admin_actions; select result_code from admin_actions_api.close_support_ticket('10000000-0000-4000-8000-000000000058','support-subject','support@example.invalid','support','support-close-request','support-close-key-0058','Resolved with customer',true); reset role;").output.split(/\r?\n/)[0]).toBe('closed')
    expect(query("set role admin_actions; select result_code||'|'||resulting_status from admin_actions_api.reopen_support_ticket('10000000-0000-4000-8000-000000000058','support-subject','support@example.invalid','support','support-reopen-request','support-reopen-key-0058','Customer requested follow-up',true); reset role;").output.split(/\r?\n/)[0]).toBe('reopened|waiting_customer')
    expect(query("select count(*) from admin_actions_api.admin_action_audit where target_reference='10000000-0000-4000-8000-000000000058' and action_type in('support_admin_reply','support_ticket_closed','support_ticket_reopened');").output).toBe('4')
  })
  it('commits support lifecycle history atomically and keeps Telegram delivery single-sourced',()=>{
    query("delete from public.customer_notification_outbox; delete from public.support_delivery_outbox; delete from public.support_ticket_messages; delete from public.support_tickets; insert into public.users(id,telegram_user_id,locale) values(2062,'9206201','en') on conflict(id) do update set telegram_user_id=excluded.telegram_user_id,locale=excluded.locale;")
    query("insert into public.support_tickets(id,user_id,web_reference,category,status,locale,topic_thread_id,topic_state) values(1062,2062,'10000000-0000-4000-8000-000000000062','order','waiting_staff','en',562,'ready');")

    query("alter table public.customer_notification_outbox add constraint test_support_reply_notification_failure check(event_type <> 'support_reply_received');")
    expect(query("insert into public.support_ticket_messages(ticket_id,direction,source_reference,body) values(1062,'staff_to_customer','web:phase19rollback01','Synthetic rollback fixture');",true).status).not.toBe(0)
    expect(query("select count(*) from public.support_ticket_messages where source_reference='web:phase19rollback01';").output).toBe('0')
    query("alter table public.customer_notification_outbox drop constraint test_support_reply_notification_failure;")

    query("insert into public.support_ticket_messages(ticket_id,direction,source_reference,body) values(1062,'staff_to_customer','web:phase19success001','Synthetic success fixture');")
    expect(query("select event_type||'|'||status from public.customer_notification_outbox where dedupe_key=(select 'support_message:staff:'||id::text from public.support_ticket_messages where source_reference='web:phase19success001');").output).toBe('support_reply_received|not_applicable')

    query("alter table public.customer_notification_outbox add constraint test_support_resolved_notification_failure check(event_type <> 'support_ticket_resolved');")
    expect(query("update public.support_tickets set status='closed',closed_at=now() where id=1062;",true).status).not.toBe(0)
    expect(query("select status from public.support_tickets where id=1062;").output).toBe('waiting_staff')
    query("alter table public.customer_notification_outbox drop constraint test_support_resolved_notification_failure;")

    query("update public.support_tickets set status='closed',closed_at=now() where id=1062;")
    expect(query("select event_type||'|'||status from public.customer_notification_outbox where event_type='support_ticket_resolved' and payload::jsonb->>'ticketReference'='10000000-0000-4000-8000-000000000062';").output).toBe('support_ticket_resolved|pending')
  })
  it('applies 0059 as a narrow, versioned Team & Roles authorization boundary',()=>{
    query("delete from admin_actions_api.admin_principal_history; delete from admin_actions_api.admin_principals; delete from admin_actions_api.admin_action_audit where action_type like 'admin_%';")
    expect(query("select pg_get_userbyid(proowner)||'|'||prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='admin_actions_api.resolve_admin_principal(text,text,boolean)'::regprocedure;").output).toBe('admin_action_executor|true|search_path=pg_catalog, admin_actions_api')
    expect(query("select has_function_privilege('admin_actions','admin_actions_api.resolve_admin_principal(text,text,boolean)','EXECUTE')||'|'||has_function_privilege('admin_readonly','admin_actions_api.list_admin_team_members(integer,integer)','EXECUTE')||'|'||has_function_privilege('public','admin_actions_api.change_admin_team_member(bigint,text,text,bigint,text,text,text,text,text,text,boolean)','EXECUTE');").output).toBe('true|true|false')
    expect(query("select has_table_privilege('admin_actions','admin_actions_api.admin_principals','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('admin_readonly','admin_actions_api.admin_principal_history','INSERT,UPDATE,DELETE')||'|'||has_table_privilege('cashly_runtime','admin_actions_api.admin_principals','SELECT,INSERT,UPDATE,DELETE');").output).toBe('false|false|false')
    expect(query("set role admin_actions; select count(*) from admin_actions_api.resolve_admin_principal('unknown-subject','unknown@example.invalid',false); reset role;").output).toBe('0')
    expect(query("set role admin_actions; select role||'|'||state||'|'||activated from admin_actions_api.resolve_admin_principal('owner-subject','owner@example.invalid',true); reset role;").output).toBe('owner|active|true')
    expect(query("set role admin_actions; select result_code||'|'||principal_id from admin_actions_api.create_admin_team_member('support@example.invalid','support','owner-subject','owner@example.invalid','owner','team-create-request','team-create-key-0001','Add isolated support member',true); reset role;").output).toMatch(/^created\|\d+$/)
    expect(query("set role admin_actions; select role||'|'||state||'|'||activated from admin_actions_api.resolve_admin_principal('support-subject','support@example.invalid',false); reset role;").output).toBe('support|active|true')
    const ownerId=query("select id from admin_actions_api.admin_principals where access_subject='owner-subject';").output
    expect(query(`set role admin_actions; select result_code from admin_actions_api.change_admin_team_member(${ownerId},'change_role','finance',1,'owner-subject','owner@example.invalid','owner','team-demote-request','team-demote-key-0001','Attempt last Owner demotion',true); reset role;`).output).toBe('last_owner')
    expect(query("set role admin_actions; select result_code from admin_actions_api.create_admin_team_member('owner2@example.invalid','owner','owner-subject','owner@example.invalid','owner','team-create-owner2','team-create-key-0002','Add second isolated Owner',true); reset role;").output).toBe('created')
    expect(query("set role admin_actions; select role||'|'||state from admin_actions_api.resolve_admin_principal('owner2-subject','owner2@example.invalid',false); reset role;").output).toBe('owner|active')
    expect(query(`set role admin_actions; select result_code||'|'||resulting_role from admin_actions_api.change_admin_team_member(${ownerId},'change_role','finance',1,'owner2-subject','owner2@example.invalid','owner','team-demote-request-2','team-demote-key-0002','Demote with another Owner active',true); reset role;`).output).toBe('changed|finance')
    expect(query("select count(*) from admin_actions_api.admin_principals where role='owner' and state='active';").output).toBe('1')
    expect(query("select count(*) from admin_actions_api.admin_principal_history where action_type in('admin_member_added','admin_member_activated','admin_role_changed');").output).toBe('6')
  })
  it('applies 0065 as aggregate-only milestone, attribution, duration, and diagnostic analytics',()=>{
    query(`insert into public.users(id,locale,created_at) values(230065,'en','2026-01-01T00:00:00Z');
      insert into public.customer_acquisition_touches(user_id,entry_channel,source,medium,campaign,fingerprint,first_observed_at,last_observed_at)
        values(230065,'web','tiktok','paid_social','phase23_fixture','11111111111111111111111111111111','2025-12-31T23:00:00Z','2025-12-31T23:00:00Z'),
              (230065,'web','google','cpc','future_touch','22222222222222222222222222222222','2026-02-01T00:00:00Z','2026-02-01T00:00:00Z');
      insert into public.customer_shopping_activity(user_id,entry_channel,offer_count,occurred_at) values(230065,'web',1,'2026-01-02T00:00:00Z');
      insert into public.cashback_claims(id,order_id,user_id,status,verification_expires_at,verified_at,claimed_at,updated_at)
        values(230065,'PHASE23-ORDER',230065,'pending','2026-01-10T00:00:00Z','2026-01-04T00:00:00Z','2026-01-03T00:00:00Z','2026-01-04T00:00:00Z');
      insert into public.affiliate_orders(sub_order_id,order_id,order_status,first_seen_at,last_synced_at)
        values('PHASE23-SUB','PHASE23-ORDER','Completed Settlement','2026-01-04T00:00:00Z','2026-01-06T00:00:00Z');
      insert into public.cashback_items(id,claim_id,sub_order_id,state,customer_share_bps,source_currency,source_commission,cashback_amount,created_at,settled_at,funded_at,updated_at)
        values(230065,230065,'PHASE23-SUB','available',3000,'USD','10.00','3.00','2026-01-04T00:00:00Z','2026-01-05T00:00:00Z','2026-01-06T00:00:00Z','2026-01-06T00:00:00Z');
      insert into public.withdrawal_requests(id,user_id,status,requested_amount_usd,payout_method,requested_at,paid_at,updated_at)
        values(230065,230065,'paid','3.00','usdt','2026-01-07T00:00:00Z','2026-01-08T00:00:00Z','2026-01-08T00:00:00Z');`)
    expect(query("select signup_at||'|'||shopping_at||'|'||order_added_at||'|'||verified_at||'|'||tracked_at||'|'||confirmed_at||'|'||available_at||'|'||withdrawal_requested_at||'|'||withdrawal_paid_at from admin_actions_api.customer_funnel_milestones_internal where user_id=230065;").output).toContain('2026-01-08')
    expect(query("set role admin_readonly; select string_agg(stage_key||':'||coalesce(customer_count::text,'unavailable'),',' order by stage_ordinal) from admin_actions_api.channel_funnel_cohort('2026-01-01','2026-01-02',false); reset role;").output).toBe('signup:1,shopper:unavailable,order_added:1,verified:1,tracked:1,confirmed:1,available:1,withdrawal_requested:1,withdrawal_paid:1')
    expect(query("set role admin_readonly; select source||'|'||signup_customers||'|'||paid_customers from admin_actions_api.channel_funnel_channels('2026-01-01','2026-01-02','latest_meaningful',null,null,null,null,null,1,25,true); reset role;").output).toBe('other|1|1')
    expect(query("select first_source||'|'||latest_meaningful_source from public.customer_acquisition_attribution_at(230065,'2026-01-08T00:00:00Z');").output).toBe('tiktok|tiktok')
    expect(query("set role admin_readonly; select sample_count||'|'||(median_seconds is not null)::text from admin_actions_api.channel_funnel_durations('2026-01-01','2026-01-02',true) where metric_key='withdrawal_requested_to_paid'; reset role;").output).toBe('1|true')
    expect(query("set role admin_readonly; select count(*) from admin_actions_api.customer_funnel_milestones_internal; reset role;",true).status).not.toBe(0)
    expect(query("select pg_get_userbyid(proowner)||'|'||prosecdef||'|'||array_to_string(proconfig,',') from pg_proc where oid='admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean)'::regprocedure;").output).toBe('admin_action_executor|true|search_path=pg_catalog, public, admin_actions_api')
    expect(query("select has_function_privilege('admin_readonly','admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean)','EXECUTE')||'|'||has_function_privilege('admin_actions','admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean)','EXECUTE')||'|'||has_function_privilege('public','admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean)','EXECUTE');").output).toBe('true|false|false')
    expect(query("set role admin_readonly; select * from admin_actions_api.channel_funnel_cohort('1900-01-01','2026-01-02',true); reset role;",true).status).not.toBe(0)
    expect(query("set role admin_readonly; select (select customer_count from admin_actions_api.channel_funnel_cohort(date_trunc('month',clock_timestamp()),date_trunc('month',clock_timestamp())+interval '1 month',true) where stage_key='signup')=(select count(*) from public.users where created_at>=date_trunc('month',clock_timestamp()) and created_at<date_trunc('month',clock_timestamp())+interval '1 month') and (select count(*) from admin_actions_api.channel_funnel_events(date_trunc('month',clock_timestamp()),date_trunc('month',clock_timestamp())+interval '1 month',true))=9 and (select count(*) from admin_actions_api.channel_funnel_durations(date_trunc('month',clock_timestamp()),date_trunc('month',clock_timestamp())+interval '1 month',true))=8 and (select count(*) from admin_actions_api.channel_funnel_diagnostics(date_trunc('month',clock_timestamp()),date_trunc('month',clock_timestamp())+interval '1 month'))>=0 and (select count(*) from admin_actions_api.channel_funnel_channels(date_trunc('month',clock_timestamp()),date_trunc('month',clock_timestamp())+interval '1 month','first',null,null,null,null,null,1,25,true))>=0; reset role;").output).toBe('t')
    expect(query("set role admin_readonly; select (select customer_count from admin_actions_api.channel_funnel_cohort(date_trunc('year',clock_timestamp()),date_trunc('year',clock_timestamp())+interval '1 year',true) where stage_key='signup')=(select count(*) from public.users where created_at>=date_trunc('year',clock_timestamp()) and created_at<date_trunc('year',clock_timestamp())+interval '1 year') and (select count(*) from admin_actions_api.channel_funnel_events(date_trunc('year',clock_timestamp()),date_trunc('year',clock_timestamp())+interval '1 year',true))=9 and (select count(*) from admin_actions_api.channel_funnel_durations(date_trunc('year',clock_timestamp()),date_trunc('year',clock_timestamp())+interval '1 year',true))=8 and (select count(*) from admin_actions_api.channel_funnel_diagnostics(date_trunc('year',clock_timestamp()),date_trunc('year',clock_timestamp())+interval '1 year'))>=0 and (select count(*) from admin_actions_api.channel_funnel_channels(date_trunc('year',clock_timestamp()),date_trunc('year',clock_timestamp())+interval '1 year','first',null,null,null,null,null,1,25,true))>=0; reset role;").output).toBe('t')
    for(const invalidRange of ["null,'2026-01-01'","'2026-01-01',null","'2026-01-01','2026-01-01'","'2026-01-02','2026-01-01'","'1900-01-01','2026-01-01'","'1970-01-01','2070-03-20'"]){
      expect(query(`set role admin_readonly; select * from admin_actions_api.channel_funnel_cohort(${invalidRange},true); reset role;`,true).status).not.toBe(0)
    }
    expect(query("set enable_seqscan=off; explain (costs off) select id from public.users where created_at>='2026-01-01' and created_at<'2026-01-02' order by created_at,id;").output).toContain('users_created_at_id_idx')
    expect(query("set enable_seqscan=off; explain (costs off) select id from public.withdrawal_requests where user_id=230065 order by requested_at,id limit 1;").output).toContain('withdrawal_requests_user_requested_id_idx')
  })
  it('applies 0066–0069 with Owner-editable drafts, atomic publication, and safe draft deletion', () => {
    expect(query("select pg_get_userbyid(relowner) from pg_class where oid='public.home_promotion_campaigns'::regclass;").output).toBe('admin_action_executor')
    expect(query("select pg_get_userbyid(relowner) from pg_class where oid='public.home_promotion_campaigns_id_seq'::regclass;").output).toBe('admin_action_executor')
    expect(query("select has_schema_privilege('admin_action_executor','cashly_runtime_api','CREATE')::text;").output).toBe('true')
    expect(query("select count(*) from pg_proc where oid in ('cashly_runtime_api.read_active_home_promotion(timestamptz)'::regprocedure,'admin_actions_api.list_home_promotion_campaigns()'::regprocedure,'admin_actions_api.save_home_promotion_campaign(bigint,integer,text,integer,boolean,boolean,timestamptz,timestamptz,jsonb,text)'::regprocedure,'admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text)'::regprocedure) and pg_get_userbyid(proowner)='admin_action_executor' and prosecdef;").output).toBe('4')
    expect(query("select has_schema_privilege('admin_action_executor','public','CREATE')::text;").output).toBe('false')
    expect(query("select count(*) from public.home_promotion_campaigns where campaign_name='11.11' and not published;").output).toBe('1')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.read_active_home_promotion('2026-11-11T12:00:00Z'); reset role;").output).toBe('0')
    expect(query("set role admin_readonly; select count(*) from admin_actions_api.list_home_promotion_campaigns(); reset role;").output).toBe('1')
    expect(query("set role cashly_runtime; select count(*) from public.home_promotion_campaigns; reset role;", true).status).not.toBe(0)
    const directRead = query("set role admin_readonly; select count(*) from public.home_promotion_campaigns; reset role;", true)
    expect(directRead.status !== 0 || directRead.output === '0').toBe(true)
    expect(query("set role admin_readonly; select * from admin_actions_api.save_home_promotion_campaign(null,null,'x',1,true,true,null,null,'{}'::jsonb,'test'); reset role;", true).status).not.toBe(0)
    const saved = query("set role admin_actions; select id||'|'||version from admin_actions_api.save_home_promotion_campaign(null,null,'Synthetic preview',10,true,true,'2026-11-11T00:00:00Z','2026-11-12T00:00:00Z','{}'::jsonb,'test-actor'); reset role;").output
    expect(saved).toMatch(/^\d+\|1$/)
    const secondDraft = query("set role admin_actions; select id||'|'||version from admin_actions_api.save_home_promotion_campaign(null,null,'Second campaign',11,true,false,'2026-11-11T00:00:00Z','2026-11-12T00:00:00Z','{}'::jsonb,'test-actor'); reset role;").output
    const [secondId, secondVersion] = secondDraft.split('|')
    const destinationContent = JSON.stringify({ products: [
      { id: 'watch-one', aliExpressProductUrl: 'https://www.aliexpress.com/item/1005001234567890.html' },
      { id: 'watch-two', aliExpressProductUrl: 'https://a.aliexpress.com/_AbCdEf?aff_fcid=test' },
      { id: 'watch-three', aliExpressProductUrl: 'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=provider-value&aff_fsk=preserve' },
    ] })
    const destinationCampaign = query(`set role admin_actions; select id from admin_actions_api.save_home_promotion_campaign(null,null,'Promotion destination persistence',12,true,false,null,null,$cashly_destination$${destinationContent}$cashly_destination$::jsonb,'test-actor'); reset role;`).output
    expect(destinationCampaign).toMatch(/^\d+$/)
    const destinationCampaignId = destinationCampaign
    expect(query(`select content #>> '{products,0,aliExpressProductUrl}' from public.home_promotion_campaigns where id=${destinationCampaignId};`).output).toBe('https://www.aliexpress.com/item/1005001234567890.html')
    expect(query(`select content #>> '{products,1,aliExpressProductUrl}' from public.home_promotion_campaigns where id=${destinationCampaignId};`).output).toBe('https://a.aliexpress.com/_AbCdEf?aff_fcid=test')
    expect(query(`select content #>> '{products,2,aliExpressProductUrl}' from public.home_promotion_campaigns where id=${destinationCampaignId};`).output).toBe('https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=provider-value&aff_fsk=preserve')
    const switched = query(`set role admin_actions; select id||'|'||version from admin_actions_api.set_home_promotion_publication(${secondId},${secondVersion},true,'test-actor'); reset role;`).output
    expect(switched).toMatch(/^\d+\|2$/)
    expect(query("select count(*) from public.home_promotion_campaigns where published;").output).toBe('1')
    expect(query(`select published::text from public.home_promotion_campaigns where id=${saved.split('|')[0]};`).output).toBe('false')
    expect(query("select has_function_privilege('admin_readonly','admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text)','EXECUTE')||'|'||has_function_privilege('admin_actions','admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text)','EXECUTE')||'|'||has_function_privilege('public','admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text)','EXECUTE');").output).toBe('false|true|false')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.read_active_home_promotion('2026-11-10T23:59:59Z'); reset role;").output).toBe('1')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.read_active_home_promotion('2026-11-11T12:00:00Z'); reset role;").output).toBe('1')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.read_active_home_promotion('2026-11-12T00:00:00Z'); reset role;").output).toBe('1')
    expect(query("set role cashly_runtime; select count(*) from cashly_runtime_api.read_active_home_promotion(null); reset role;").output).toBe('0')
    expect(query("select count(*) from pg_proc where oid='admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text)'::regprocedure and pg_get_userbyid(proowner)='admin_action_executor' and prosecdef;").output).toBe('1')
    expect(query("select has_function_privilege('admin_readonly','admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text)','EXECUTE')||'|'||has_function_privilege('admin_actions','admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text)','EXECUTE')||'|'||has_function_privilege('public','admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text)','EXECUTE');").output).toBe('false|true|false')
    const deleteContent = JSON.stringify({ products: [{id:'p1'}], categories: [{key:'c1'},{key:'c2'}], tiles: [{id:'t1'}] })
    const deleteDraft = query(`set role admin_actions; select id||'|'||version from admin_actions_api.save_home_promotion_campaign(null,null,'Typed delete target',13,true,false,null,null,$cashly_delete$${deleteContent}$cashly_delete$::jsonb,'test-actor'); reset role;`).output
    const [deleteId, deleteVersion] = deleteDraft.split('|')
    expect(query(`set role admin_actions; select deleted::text||'|'||reason from admin_actions_api.delete_draft_home_promotion_campaign(${deleteId},${deleteVersion},'wrong name','test-actor'); reset role;`).output).toBe('false|name_mismatch')
    expect(query(`set role admin_actions; select deleted::text||'|'||products||'|'||categories||'|'||tiles from admin_actions_api.delete_draft_home_promotion_campaign(${deleteId},${deleteVersion},'Typed delete target','test-actor'); reset role;`).output).toBe('true|1|2|1')
    expect(query(`select count(*) from public.home_promotion_campaigns where id=${deleteId};`).output).toBe('0')
    expect(query(`set role admin_actions; select deleted::text||'|'||reason from admin_actions_api.delete_draft_home_promotion_campaign(${secondId},2,'Second campaign','test-actor'); reset role;`).output).toBe('false|live_campaign')
    expect(query(`select published::text from public.home_promotion_campaigns where id=${secondId};`).output).toBe('true')
  }, 30000)
  it('preserves a pre-existing executor CREATE privilege when the 0066 ownership block runs', () => {
    const migration=readFileSync(resolve('drizzle/0066_signed_in_home_promotions.sql'),'utf8')
    const ownershipBlock=migration.match(/DO \$\$[\s\S]*?END \$\$;/)?.[0]
    expect(ownershipBlock).toBeDefined()
    query('grant create on schema public to admin_action_executor;')
    try {
      query(`begin; set role neondb_owner; ${ownershipBlock}\ncommit;`)
      expect(query("select has_schema_privilege('admin_action_executor','public','CREATE')::text;").output).toBe('true')
    } finally {
      query('revoke create on schema public from admin_action_executor;')
    }
    expect(query("select has_schema_privilege('admin_action_executor','public','CREATE')::text;").output).toBe('false')
  })
})
