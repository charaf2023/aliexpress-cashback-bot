import { desc, eq, inArray, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  users,
  withdrawalPayouts,
  withdrawalRequests,
} from '../db/schema'
import { releaseWithdrawalRequest } from '../withdrawals/service'

export type AdminWithdrawalStatus =
  | 'requested'
  | 'processing'
  | 'paid'
  | 'rejected'
  | 'cancelled'
  | 'failed'

export interface AdminWithdrawalSummary {
  id: number
  requestedAmountUsd: string
  payoutMethod: string
  status: AdminWithdrawalStatus
  requestedAt: Date
}

export interface AdminWithdrawalDetails extends AdminWithdrawalSummary {
  walletAddress: string | null
  walletNetwork: string | null
  phoneNumber: string | null
  mobileOperator: string | null
  customerTelegramUserId: string | null
}

export type AdminWithdrawalActionOutcome =
  | 'updated'
  | 'already_processing'
  | 'already_rejected'
  | 'already_failed'
  | 'already_paid'
  | 'not_found'
  | 'status_conflict'
  | 'wrong_method'

export interface AdminWithdrawalActionResult {
  outcome: AdminWithdrawalActionOutcome
  requestId: number
  status: AdminWithdrawalStatus | null
  requestedAmountUsd: string | null
  customerTelegramUserId: string | null
}

interface UsdtPayoutInput {
  payoutMethod: 'usdt_wallet'
  requestId: number
  actualUsdtAmount: string
  externalReference?: string | null
  adminNote?: string | null
  processedByAdminTelegramUserId: string
}

interface MobileTopupPayoutInput {
  payoutMethod: 'mobile_topup'
  requestId: number
  exchangeRateUsdToDzd: string
  actualDzdDelivered: string
  externalReference?: string | null
  adminNote?: string | null
  processedByAdminTelegramUserId: string
}

export type MarkWithdrawalPaidInput =
  | UsdtPayoutInput
  | MobileTopupPayoutInput

export interface MarkWithdrawalPaidOptions {
  /** Test-only fault injection; the single SQL statement must roll back. */
  simulateAtomicFailure?: boolean
}

interface TransitionRow extends Record<string, unknown> {
  request_id: number
  status: string
  requested_amount_usd: string
  telegram_user_id: string
}

interface PayoutRow extends TransitionRow {
  payout_id: number
}

const MAX_DECIMAL_INTEGER_DIGITS = 30
const MAX_DECIMAL_SCALE = 12
const MAX_EXTERNAL_REFERENCE_LENGTH = 500
const MAX_ADMIN_NOTE_LENGTH = 2000

function normalizeRequestId(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Withdrawal request ID is invalid.')
  }

  return value
}

export function parseAdminWithdrawalRequestId(value: string): number {
  const normalized = value.trim()
  if (!/^[1-9]\d{0,14}$/.test(normalized)) {
    throw new Error('Withdrawal request ID is invalid.')
  }

  return normalizeRequestId(Number(normalized))
}

export function normalizePositivePayoutDecimal(
  value: string,
  fieldName = 'Payout amount',
): string {
  const normalized = value.trim()
  const pattern = new RegExp(
    `^(?:0|[1-9]\\d{0,${MAX_DECIMAL_INTEGER_DIGITS - 1}})(?:\\.\\d{1,${MAX_DECIMAL_SCALE}})?$`,
  )

  if (!pattern.test(normalized) || !/[1-9]/.test(normalized)) {
    throw new Error(`${fieldName} must be a positive exact decimal.`)
  }

  return normalized
}

function normalizeOptionalText(
  value: string | null | undefined,
  maximumLength: number,
  fieldName: string,
): string | null {
  if (value === null || value === undefined) {
    return null
  }

  const normalized = value.trim()
  if (normalized.length > maximumLength) {
    throw new Error(`${fieldName} is too long.`)
  }

  return normalized.length > 0 ? normalized : null
}

function normalizeAdminTelegramUserId(value: string): string {
  const normalized = value.trim()
  if (!/^[1-9]\d{4,19}$/.test(normalized)) {
    throw new Error('Admin Telegram user ID is invalid.')
  }

  return normalized
}

function isAdminWithdrawalStatus(
  value: string,
): value is AdminWithdrawalStatus {
  return (
    value === 'requested' ||
    value === 'processing' ||
    value === 'paid' ||
    value === 'rejected' ||
    value === 'cancelled' ||
    value === 'failed'
  )
}

function actionResultFromRow(
  row: TransitionRow,
  outcome: AdminWithdrawalActionOutcome,
): AdminWithdrawalActionResult {
  if (!isAdminWithdrawalStatus(row.status)) {
    throw new Error('Withdrawal request status is invalid.')
  }

  return {
    outcome,
    requestId: row.request_id,
    status: row.status,
    requestedAmountUsd: row.requested_amount_usd,
    customerTelegramUserId: row.telegram_user_id,
  }
}

function emptyActionResult(
  requestId: number,
  outcome: 'not_found' | 'status_conflict' | 'wrong_method',
  details?: AdminWithdrawalDetails | null,
): AdminWithdrawalActionResult {
  return {
    outcome,
    requestId,
    status: details?.status ?? null,
    requestedAmountUsd: details?.requestedAmountUsd ?? null,
    customerTelegramUserId: details?.customerTelegramUserId ?? null,
  }
}

export async function listAdminWithdrawals(
  env: DatabaseEnv,
  limit = 20,
): Promise<AdminWithdrawalSummary[]> {
  const normalizedLimit = Math.min(
    Math.max(Number.isSafeInteger(limit) ? limit : 20, 1),
    50,
  )
  const db = createDatabase(env)
  const rows = await db
    .select({
      id: withdrawalRequests.id,
      requestedAmountUsd: withdrawalRequests.requestedAmountUsd,
      payoutMethod: withdrawalRequests.payoutMethod,
      status: withdrawalRequests.status,
      requestedAt: withdrawalRequests.requestedAt,
    })
    .from(withdrawalRequests)
    .where(
      inArray(withdrawalRequests.status, ['requested', 'processing']),
    )
    .orderBy(desc(withdrawalRequests.requestedAt))
    .limit(normalizedLimit)

  return rows.flatMap((row) =>
    isAdminWithdrawalStatus(row.status) ? [{ ...row, status: row.status }] : [],
  )
}

export async function getAdminWithdrawal(
  requestId: number,
  env: DatabaseEnv,
): Promise<AdminWithdrawalDetails | null> {
  const normalizedRequestId = normalizeRequestId(requestId)
  const db = createDatabase(env)
  const [row] = await db
    .select({
      id: withdrawalRequests.id,
      requestedAmountUsd: withdrawalRequests.requestedAmountUsd,
      payoutMethod: withdrawalRequests.payoutMethod,
      status: withdrawalRequests.status,
      requestedAt: withdrawalRequests.requestedAt,
      walletAddress: withdrawalRequests.walletAddress,
      walletNetwork: withdrawalRequests.walletNetwork,
      phoneNumber: withdrawalRequests.phoneNumber,
      mobileOperator: withdrawalRequests.mobileOperator,
      customerTelegramUserId: users.telegramUserId,
    })
    .from(withdrawalRequests)
    .innerJoin(users, eq(users.id, withdrawalRequests.userId))
    .where(eq(withdrawalRequests.id, normalizedRequestId))
    .limit(1)

  if (!row || !isAdminWithdrawalStatus(row.status)) {
    return null
  }

  return { ...row, status: row.status }
}

async function currentActionResult(
  requestId: number,
  env: DatabaseEnv,
  expectedStatus: AdminWithdrawalStatus,
  alreadyOutcome: AdminWithdrawalActionOutcome,
): Promise<AdminWithdrawalActionResult> {
  const details = await getAdminWithdrawal(requestId, env)
  if (!details) {
    return emptyActionResult(requestId, 'not_found')
  }

  if (details.status === expectedStatus) {
    return {
      outcome: alreadyOutcome,
      requestId,
      status: details.status,
      requestedAmountUsd: details.requestedAmountUsd,
      customerTelegramUserId: details.customerTelegramUserId,
    }
  }

  return emptyActionResult(requestId, 'status_conflict', details)
}

export async function markWithdrawalProcessing(
  requestId: number,
  env: DatabaseEnv,
): Promise<AdminWithdrawalActionResult> {
  const normalizedRequestId = normalizeRequestId(requestId)
  const db = createDatabase(env)
  const updated = await db.execute<TransitionRow>(sql`
    with updated_request as (
      update withdrawal_requests request
      set
        status = 'processing',
        processing_at = coalesce(request.processing_at, now()),
        updated_at = now()
      where request.id = ${normalizedRequestId}
        and request.status = 'requested'
      returning request.id, request.status, request.requested_amount_usd,
        request.user_id
    )
    select
      request.id as request_id,
      request.status,
      request.requested_amount_usd,
      account.telegram_user_id
    from updated_request request
    inner join users account on account.id = request.user_id
  `)
  const row = updated.rows[0]
  if (row) {
    return actionResultFromRow(row, 'updated')
  }

  return currentActionResult(
    normalizedRequestId,
    env,
    'processing',
    'already_processing',
  )
}

export async function markWithdrawalRejected(
  requestId: number,
  env: DatabaseEnv,
): Promise<AdminWithdrawalActionResult> {
  const normalizedRequestId = normalizeRequestId(requestId)
  const before = await getAdminWithdrawal(normalizedRequestId, env)
  if (!before) {
    return emptyActionResult(normalizedRequestId, 'not_found')
  }
  if (before.status === 'rejected') {
    return {
      outcome: 'already_rejected',
      requestId: before.id,
      status: before.status,
      requestedAmountUsd: before.requestedAmountUsd,
      customerTelegramUserId: before.customerTelegramUserId,
    }
  }
  if (before.status !== 'requested') {
    return emptyActionResult(normalizedRequestId, 'status_conflict', before)
  }

  let alreadyReleased = false
  try {
    const release = await releaseWithdrawalRequest(
      normalizedRequestId,
      'rejected',
      env,
    )
    alreadyReleased = release.alreadyReleased
  } catch {
    return currentActionResult(
      normalizedRequestId,
      env,
      'rejected',
      'already_rejected',
    )
  }

  const after = await getAdminWithdrawal(normalizedRequestId, env)
  if (!after || after.status !== 'rejected') {
    throw new Error('Withdrawal rejection could not be verified.')
  }

  return {
    outcome: alreadyReleased ? 'already_rejected' : 'updated',
    requestId: after.id,
    status: after.status,
    requestedAmountUsd: after.requestedAmountUsd,
    customerTelegramUserId: after.customerTelegramUserId,
  }
}

/**
 * Releases a processing request only when no external payout was delivered.
 * This action must never be used after money or top-up value was sent.
 */
export async function markWithdrawalFailed(
  requestId: number,
  env: DatabaseEnv,
): Promise<AdminWithdrawalActionResult> {
  const normalizedRequestId = normalizeRequestId(requestId)
  const db = createDatabase(env)
  const failed = await db.execute<TransitionRow>(sql`
    with target_request as materialized (
      select id, status, requested_amount_usd, user_id
      from withdrawal_requests
      where id = ${normalizedRequestId}
      for update
    ),
    mapped_items as materialized (
      select item.id
      from withdrawal_request_items mapping
      inner join cashback_items item on item.id = mapping.cashback_item_id
      cross join target_request request
      where mapping.withdrawal_request_id = request.id
      order by item.id
      for update of item
    ),
    mapping_total as (
      select count(*)::integer as item_count from mapped_items
    ),
    failure_guard as (
      select request.id, request.requested_amount_usd, request.user_id,
        total.item_count
      from target_request request
      cross join mapping_total total
      where request.status = 'processing'
        and total.item_count > 0
        and not exists (
          select 1
          from withdrawal_payouts payout
          where payout.withdrawal_request_id = request.id
        )
    ),
    released_items as (
      update cashback_items item
      set state = 'available', updated_at = now()
      from mapped_items mapped, failure_guard guard
      where item.id = mapped.id
        and item.state = 'reserved_for_withdrawal'
      returning item.id
    ),
    release_assertion as (
      select 1 / case
        when guard.id is null then 1
        when (select count(*) from released_items) = guard.item_count then 1
        else 0
      end as safety_check
      from (select 1) singleton
      left join failure_guard guard on true
    ),
    failed_request as (
      update withdrawal_requests request
      set status = 'failed', failed_at = now(), updated_at = now()
      from failure_guard guard
      where request.id = guard.id
        and (select safety_check from release_assertion) = 1
      returning request.id, request.status, request.requested_amount_usd,
        request.user_id
    )
    select
      request.id as request_id,
      request.status,
      request.requested_amount_usd,
      account.telegram_user_id
    from failed_request request
    inner join users account on account.id = request.user_id
  `)
  const row = failed.rows[0]
  if (row) {
    return actionResultFromRow(row, 'updated')
  }

  return currentActionResult(
    normalizedRequestId,
    env,
    'failed',
    'already_failed',
  )
}

async function alreadyPaidResult(
  requestId: number,
  env: DatabaseEnv,
): Promise<AdminWithdrawalActionResult | null> {
  const db = createDatabase(env)
  const [row] = await db
    .select({
      requestId: withdrawalRequests.id,
      status: withdrawalRequests.status,
      requestedAmountUsd: withdrawalRequests.requestedAmountUsd,
      customerTelegramUserId: users.telegramUserId,
      payoutId: withdrawalPayouts.id,
    })
    .from(withdrawalRequests)
    .innerJoin(users, eq(users.id, withdrawalRequests.userId))
    .innerJoin(
      withdrawalPayouts,
      eq(
        withdrawalPayouts.withdrawalRequestId,
        withdrawalRequests.id,
      ),
    )
    .where(eq(withdrawalRequests.id, requestId))
    .limit(1)

  if (!row || row.status !== 'paid') {
    return null
  }

  return {
    outcome: 'already_paid',
    requestId: row.requestId,
    status: 'paid',
    requestedAmountUsd: row.requestedAmountUsd,
    customerTelegramUserId: row.customerTelegramUserId,
  }
}

export async function markWithdrawalPaid(
  input: MarkWithdrawalPaidInput,
  env: DatabaseEnv,
  options: MarkWithdrawalPaidOptions = {},
): Promise<AdminWithdrawalActionResult> {
  const requestId = normalizeRequestId(input.requestId)
  const adminTelegramUserId = normalizeAdminTelegramUserId(
    input.processedByAdminTelegramUserId,
  )
  const expectedMethod = input.payoutMethod
  const actualPayoutCurrency =
    expectedMethod === 'usdt_wallet' ? 'USDT' : 'DZD'
  const actualPayoutAmount = normalizePositivePayoutDecimal(
    expectedMethod === 'usdt_wallet'
      ? input.actualUsdtAmount
      : input.actualDzdDelivered,
    'Actual payout amount',
  )
  const exchangeRate =
    expectedMethod === 'mobile_topup'
      ? normalizePositivePayoutDecimal(
          input.exchangeRateUsdToDzd,
          'USD to DZD exchange rate',
        )
      : null
  const externalReference = normalizeOptionalText(
    input.externalReference,
    MAX_EXTERNAL_REFERENCE_LENGTH,
    'External reference',
  )
  const adminNote = normalizeOptionalText(
    input.adminNote,
    MAX_ADMIN_NOTE_LENGTH,
    'Admin note',
  )
  const existing = await alreadyPaidResult(requestId, env)
  if (existing) {
    return existing
  }

  const db = createDatabase(env)
  let result
  try {
    result = await db.execute<PayoutRow>(sql`
      with target_request as materialized (
        select id, user_id, status, payout_method, requested_amount_usd
        from withdrawal_requests
        where id = ${requestId}
        for update
      ),
      mapped_items as materialized (
        select item.id, item.state
        from withdrawal_request_items mapping
        inner join cashback_items item on item.id = mapping.cashback_item_id
        cross join target_request request
        where mapping.withdrawal_request_id = request.id
        order by item.id
        for update of item
      ),
      mapping_totals as (
        select
          count(*)::integer as item_count,
          count(*) filter (
            where state = 'reserved_for_withdrawal'
          )::integer as reserved_item_count
        from mapped_items
      ),
      payment_guard as (
        select request.id, request.user_id, request.requested_amount_usd,
          totals.item_count
        from target_request request
        cross join mapping_totals totals
        where request.status = 'processing'
          and request.payout_method = ${expectedMethod}
          and totals.item_count > 0
          and totals.reserved_item_count = totals.item_count
      ),
      created_payout as (
        insert into withdrawal_payouts (
          withdrawal_request_id,
          payout_method,
          accounting_amount_usd,
          actual_payout_currency,
          actual_payout_amount,
          exchange_rate_usd_to_payout_currency,
          external_reference,
          admin_note,
          processed_by_admin_telegram_user_id,
          paid_at
        )
        select
          guard.id,
          ${expectedMethod},
          guard.requested_amount_usd,
          ${actualPayoutCurrency},
          cast(${actualPayoutAmount} as numeric),
          cast(${exchangeRate} as numeric),
          ${externalReference},
          ${adminNote},
          ${adminTelegramUserId},
          now()
        from payment_guard guard
        on conflict (withdrawal_request_id) do nothing
        returning id, withdrawal_request_id
      ),
      paid_items as (
        update cashback_items item
        set state = 'paid', paid_at = now(), updated_at = now()
        from mapped_items mapped, created_payout payout
        where item.id = mapped.id
          and item.state = 'reserved_for_withdrawal'
        returning item.id
      ),
      payment_assertion as (
        select 1 / case
          when payout.id is null then 1
          when ${options.simulateAtomicFailure === true} then 0
          when (select count(*) from paid_items) = guard.item_count then 1
          else 0
        end as safety_check
        from (select 1) singleton
        left join payment_guard guard on true
        left join created_payout payout on true
      ),
      paid_request as (
        update withdrawal_requests request
        set status = 'paid', paid_at = now(), updated_at = now()
        from payment_guard guard, created_payout payout
        where request.id = guard.id
          and payout.withdrawal_request_id = request.id
          and request.status = 'processing'
          and (select safety_check from payment_assertion) = 1
        returning request.id, request.status, request.requested_amount_usd,
          request.user_id, payout.id as payout_id
      )
      select
        request.id as request_id,
        request.status,
        request.requested_amount_usd,
        request.payout_id,
        account.telegram_user_id
      from paid_request request
      inner join users account on account.id = request.user_id
    `)
  } catch (error) {
    const concurrentlyPaid = await alreadyPaidResult(requestId, env)
    if (concurrentlyPaid) {
      return concurrentlyPaid
    }
    throw error
  }

  const paid = result.rows[0]
  if (paid) {
    return actionResultFromRow(paid, 'updated')
  }

  const concurrentlyPaid = await alreadyPaidResult(requestId, env)
  if (concurrentlyPaid) {
    return concurrentlyPaid
  }

  const details = await getAdminWithdrawal(requestId, env)
  if (!details) {
    return emptyActionResult(requestId, 'not_found')
  }
  if (details.payoutMethod !== expectedMethod) {
    return emptyActionResult(requestId, 'wrong_method', details)
  }

  return emptyActionResult(requestId, 'status_conflict', details)
}
