import { eq, sql } from 'drizzle-orm'
import {
  getCashbackBusinessConfig,
  type CashbackBusinessEnv,
} from '../cashback/config'
import { getUserUsdCashbackBalance } from '../cashback/balance'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { withdrawalRequests } from '../db/schema'
import {
  addExactUsd,
  isPositiveExactUsd,
  normalizeExactUsd,
} from './exact-decimal'

export type WithdrawalPayoutMethod = 'usdt_wallet' | 'mobile_topup'
export type WithdrawalRequestStatus =
  | 'requested'
  | 'processing'
  | 'paid'
  | 'rejected'
  | 'cancelled'
  | 'failed'
export type WithdrawalReleaseStatus = 'rejected' | 'cancelled'

export type WithdrawalEnv = DatabaseEnv & CashbackBusinessEnv

interface UsdtWalletDestination {
  payoutMethod: 'usdt_wallet'
  walletAddress: string
  walletNetwork: string
}

interface MobileTopupDestination {
  payoutMethod: 'mobile_topup'
  phoneNumber: string
  mobileOperator?: string | null
}

export type WithdrawalDestination =
  | UsdtWalletDestination
  | MobileTopupDestination

export interface CreateWithdrawalRequestInput {
  userId: number
  destination?: WithdrawalDestination
  allocations?: readonly WithdrawalAllocationInput[]
  expectedAmountUsd?: string
  idempotencyKey?: string
}

export interface WithdrawalAllocationInput {
  paymentMethodId: number
  amountUsd: string
  destinationType: 'usdt_wallet' | 'mobile_topup'
  destinationData: Record<string, string>
}

export type CreateWithdrawalRequestResultCode =
  | 'requested'
  | 'below_minimum'
  | 'no_available_balance'
  | 'balance_changed'
  | 'active_request'
  | 'invalid_allocations'

export interface CreateWithdrawalRequestResult {
  successful: boolean
  result: CreateWithdrawalRequestResultCode
  withdrawalRequestId: number | null
  requestedAmountUsd: string | null
  reservedItemCount: number
  availableUsd: string
  minimumUsd: string
  remainingUsd: string
}

export interface ReleaseWithdrawalRequestResult {
  withdrawalRequestId: number
  status: WithdrawalReleaseStatus
  releasedItemCount: number
  alreadyReleased: boolean
}

interface ReservationRow extends Record<string, unknown> {
  withdrawal_request_id: number
  status: string
  requested_amount_usd: string
  item_count: number
}

interface NormalizedAllocationInput {
  paymentMethodId: number
  amountUsd: string
  destinationData: Record<string, string>
}

interface ReleaseRow extends Record<string, unknown> {
  withdrawal_request_id: number
  status: string
  released_item_count: number
}

interface NormalizedDestination {
  payoutMethod: WithdrawalPayoutMethod
  walletAddress: string | null
  walletNetwork: string | null
  phoneNumber: string | null
  mobileOperator: string | null
}

const MIN_WALLET_ADDRESS_LENGTH = 8
const MAX_WALLET_ADDRESS_LENGTH = 256
const MAX_WALLET_NETWORK_LENGTH = 64
const MAX_PHONE_NUMBER_LENGTH = 32
const MAX_MOBILE_OPERATOR_LENGTH = 100

function normalizePositiveId(value: number, fieldName: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${fieldName} is invalid.`)
  }

  return value
}

function requireTrimmedText(
  value: unknown,
  fieldName: string,
  maximumLength: number,
): string {
  if (typeof value !== 'string') {
    throw new Error(`${fieldName} is invalid.`)
  }

  const normalized = value.trim()

  if (normalized.length === 0 || normalized.length > maximumLength) {
    throw new Error(`${fieldName} is invalid.`)
  }

  return normalized
}

export function normalizeUsdtNetwork(value: unknown): string {
  const normalized = requireTrimmedText(
    value,
    'walletNetwork',
    MAX_WALLET_NETWORK_LENGTH,
  )

  if (normalized.length < 2) {
    throw new Error('walletNetwork is invalid.')
  }

  return normalized
}

export function normalizeUsdtWalletAddress(value: unknown): string {
  const normalized = requireTrimmedText(
    value,
    'walletAddress',
    MAX_WALLET_ADDRESS_LENGTH,
  )

  if (
    normalized.length < MIN_WALLET_ADDRESS_LENGTH ||
    /\s/.test(normalized)
  ) {
    throw new Error('walletAddress is invalid.')
  }

  return normalized
}

export function normalizeMobilePhoneNumber(value: unknown): string {
  const normalized = requireTrimmedText(
    value,
    'phoneNumber',
    MAX_PHONE_NUMBER_LENGTH,
  )
  const digitCount = (normalized.match(/\d/g) ?? []).length

  if (!/^\+?[0-9 ()-]+$/.test(normalized) || digitCount < 6) {
    throw new Error('phoneNumber is invalid.')
  }

  return normalized
}

export function normalizeMobileOperator(value: unknown): string {
  return requireTrimmedText(
    value,
    'mobileOperator',
    MAX_MOBILE_OPERATOR_LENGTH,
  )
}

export function normalizeWithdrawalExpectedAmountUsd(
  value: unknown,
): string {
  if (typeof value !== 'string') {
    throw new Error('expectedAmountUsd is invalid.')
  }

  const normalized = value.trim()
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/.test(normalized)) {
    throw new Error('expectedAmountUsd is invalid.')
  }

  return normalized
}

function optionalTrimmedText(
  value: unknown,
  fieldName: string,
  maximumLength: number,
): string | null {
  if (value === null || value === undefined) {
    return null
  }

  if (typeof value !== 'string') {
    throw new Error(`${fieldName} is invalid.`)
  }

  const normalized = value.trim()

  if (normalized.length > maximumLength) {
    throw new Error(`${fieldName} is invalid.`)
  }

  return normalized.length > 0 ? normalized : null
}

export function normalizeWithdrawalDestination(
  destination: WithdrawalDestination,
): NormalizedDestination {
  if (typeof destination !== 'object' || destination === null) {
    throw new Error('Payout destination is invalid.')
  }

  if (destination.payoutMethod === 'usdt_wallet') {
    return {
      payoutMethod: 'usdt_wallet',
      walletAddress: normalizeUsdtWalletAddress(
        destination.walletAddress,
      ),
      walletNetwork: normalizeUsdtNetwork(destination.walletNetwork),
      phoneNumber: null,
      mobileOperator: null,
    }
  }

  if (destination.payoutMethod === 'mobile_topup') {
    return {
      payoutMethod: 'mobile_topup',
      walletAddress: null,
      walletNetwork: null,
      phoneNumber: normalizeMobilePhoneNumber(destination.phoneNumber),
      mobileOperator: optionalTrimmedText(
        destination.mobileOperator,
        'mobileOperator',
        MAX_MOBILE_OPERATOR_LENGTH,
      ),
    }
  }

  throw new Error('Payout method is not supported.')
}

export function normalizeWithdrawalAllocations(
  allocations: readonly WithdrawalAllocationInput[],
): NormalizedAllocationInput[] {
  if (!Array.isArray(allocations) || allocations.length < 1 || allocations.length > 5) {
    throw new Error('Between one and five payout allocations are required.')
  }
  const methodIds = new Set<number>()
  const normalized = allocations.map((allocation) => {
    if (
      !allocation
      || !Number.isSafeInteger(allocation.paymentMethodId)
      || allocation.paymentMethodId <= 0
      || methodIds.has(allocation.paymentMethodId)
    ) throw new Error('Each payment method may be allocated once.')
    const amountUsd = normalizeExactUsd(allocation.amountUsd)
    if (!isPositiveExactUsd(amountUsd)) {
      throw new Error('Allocation amounts must be positive.')
    }
    const destination = allocation.destinationType === 'usdt_wallet'
      ? normalizeWithdrawalDestination({
          payoutMethod: 'usdt_wallet',
          walletAddress: allocation.destinationData.walletAddress,
          walletNetwork: allocation.destinationData.walletNetwork,
        })
      : allocation.destinationType === 'mobile_topup'
        ? normalizeWithdrawalDestination({
            payoutMethod: 'mobile_topup',
            phoneNumber: allocation.destinationData.phoneNumber,
            mobileOperator: allocation.destinationData.mobileOperator,
          })
        : null
    if (!destination) throw new Error('Allocation destination is unsupported.')
    if (
      destination.payoutMethod === 'mobile_topup'
      && destination.mobileOperator === null
    ) throw new Error('Mobile operator is required for this allocation.')
    const destinationData: Record<string, string> =
      destination.payoutMethod === 'usdt_wallet'
        ? {
            walletAddress: destination.walletAddress as string,
            walletNetwork: destination.walletNetwork as string,
          }
        : {
            phoneNumber: destination.phoneNumber as string,
            mobileOperator: destination.mobileOperator as string,
          }
    methodIds.add(allocation.paymentMethodId)
    return {
      paymentMethodId: allocation.paymentMethodId,
      amountUsd,
      destinationData,
    }
  })
  addExactUsd(normalized.map((allocation) => allocation.amountUsd))
  return normalized
}

export async function hasActiveWithdrawalRequest(
  userId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const normalizedUserId = normalizePositiveId(userId, 'userId')
  const db = createDatabase(env)
  const [activeRequest] = await db
    .select({ id: withdrawalRequests.id })
    .from(withdrawalRequests)
    .where(
      sql`${withdrawalRequests.userId} = ${normalizedUserId}
        and ${withdrawalRequests.status} in ('requested', 'processing')`,
    )
    .limit(1)

  return activeRequest !== undefined
}

function isFinalReleaseStatus(
  value: string,
): value is WithdrawalReleaseStatus {
  return value === 'rejected' || value === 'cancelled'
}

function isZeroDecimal(value: string): boolean {
  return /^0+(?:\.0+)?$/.test(value.trim())
}

function normalizeCustomerIdempotencyKey(value: unknown): string | null {
  if (value === undefined) return null
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(value)) {
    throw new Error('idempotencyKey is invalid.')
  }
  return value
}

async function existingIdempotentWithdrawal(
  userId: number,
  idempotencyKey: string | null,
  env: DatabaseEnv,
): Promise<ReservationRow | null> {
  if (!idempotencyKey) return null
  const db = createDatabase(env)
  const result = await db.execute<ReservationRow>(sql`
    select request.id as withdrawal_request_id, request.status,
      request.requested_amount_usd,
      count(mapping.id)::integer as item_count
    from public.withdrawal_requests request
    left join public.withdrawal_request_items mapping
      on mapping.withdrawal_request_id = request.id
    where request.user_id = ${userId}
      and request.customer_idempotency_key = ${idempotencyKey}
    group by request.id, request.status, request.requested_amount_usd
    limit 1
  `)
  return result.rows[0] ?? null
}

export async function createWithdrawalRequest(
  input: CreateWithdrawalRequestInput,
  env: WithdrawalEnv,
): Promise<CreateWithdrawalRequestResult> {
  const userId = normalizePositiveId(input.userId, 'userId')
  const hasLegacyDestination = input.destination !== undefined
  const hasAllocations = input.allocations !== undefined
  if (hasLegacyDestination === hasAllocations) {
    throw new Error('Provide either one legacy destination or payout allocations.')
  }
  const destination = input.destination === undefined
    ? null
    : normalizeWithdrawalDestination(input.destination)
  const allocations = input.allocations === undefined
    ? null
    : normalizeWithdrawalAllocations(input.allocations)
  const expectedAmountUsd =
    input.expectedAmountUsd === undefined
      ? null
      : normalizeWithdrawalExpectedAmountUsd(input.expectedAmountUsd)
  const idempotencyKey = normalizeCustomerIdempotencyKey(input.idempotencyKey)
  const db = createDatabase(env)
  const business = await getCashbackBusinessConfig(env, db)
  const minimumUsd = business.customerMinimumWithdrawalUsd
  const minimumVersionId = business.minimumWithdrawalVersionId
  const replay = await existingIdempotentWithdrawal(userId, idempotencyKey, env)
  if (replay) {
    return {
      successful: true,
      result: 'requested',
      withdrawalRequestId: replay.withdrawal_request_id,
      requestedAmountUsd: replay.requested_amount_usd,
      reservedItemCount: replay.item_count,
      availableUsd: '0',
      minimumUsd,
      remainingUsd: '0',
    }
  }
  const activeBeforeReservation = await hasActiveWithdrawalRequest(
    userId,
    env,
  )

  if (activeBeforeReservation) {
    const balance = await getUserUsdCashbackBalance(userId, env)
    return {
      successful: false,
      result: 'active_request',
      withdrawalRequestId: null,
      requestedAmountUsd: null,
      reservedItemCount: 0,
      availableUsd: balance.availableUsd,
      minimumUsd: balance.minimumWithdrawalUsd,
      remainingUsd: balance.remainingToMinimumUsd,
    }
  }

  let reservation
  try {
    if (allocations !== null) {
      const allocationJson = JSON.stringify(allocations.map((allocation) => ({
        payment_method_id: allocation.paymentMethodId,
        amount_usd: allocation.amountUsd,
        destination_data: allocation.destinationData,
      })))
      reservation = await db.execute<ReservationRow>(sql`
      with input_allocations as materialized (
        select
          input.payment_method_id,
          cast(input.amount_usd as numeric) as amount_usd,
          input.destination_data
        from jsonb_to_recordset(cast(${allocationJson} as jsonb)) as input(
          payment_method_id integer,
          amount_usd text,
          destination_data jsonb
        )
      ),
      selected_methods as materialized (
        select
          input.payment_method_id,
          input.amount_usd,
          input.destination_data,
          method.code,
          method.display_name,
          method.payout_currency,
          method.destination_type,
          method.minimum_allocation_usd,
          method.maximum_allocation_usd
        from input_allocations input
        inner join withdrawal_payment_methods method
          on method.id = input.payment_method_id
        where method.enabled = true
          and method.destination_type in ('usdt_wallet', 'mobile_topup')
        order by method.id
        for key share of method
      ),
      allocation_stats as (
        select
          (select count(*)::integer from input_allocations) as input_count,
          count(*)::integer as method_count,
          count(distinct payment_method_id)::integer as distinct_method_count,
          coalesce(sum(amount_usd), 0) as allocation_total,
          coalesce(bool_and(
            amount_usd > 0
            and amount_usd >= minimum_allocation_usd
            and (
              maximum_allocation_usd is null
              or amount_usd <= maximum_allocation_usd
            )
            and jsonb_typeof(destination_data) = 'object'
            and (
              (
                destination_type = 'usdt_wallet'
                and destination_data ?& array['walletAddress', 'walletNetwork']
                and destination_data - array['walletAddress', 'walletNetwork'] = '{}'::jsonb
                and length(btrim(destination_data->>'walletAddress')) between 8 and 256
                and (destination_data->>'walletAddress') !~ '[[:space:]]'
                and length(btrim(destination_data->>'walletNetwork')) between 2 and 64
              )
              or
              (
                destination_type = 'mobile_topup'
                and destination_data ?& array['phoneNumber', 'mobileOperator']
                and destination_data - array['phoneNumber', 'mobileOperator'] = '{}'::jsonb
                and length(btrim(destination_data->>'phoneNumber')) between 6 and 32
                and length(btrim(destination_data->>'mobileOperator')) between 1 and 100
              )
            )
          ), false) as allocations_valid
        from selected_methods
      ),
      eligible_parent_orders as materialized (
        select distinct claim.order_id
        from cashback_items item
        inner join cashback_claims claim on claim.id = item.claim_id
        where claim.user_id = ${userId} and item.state = 'available'
        order by claim.order_id
      ),
      order_locks as materialized (
        select pg_advisory_xact_lock(hashtextextended('order-reconciliation:' || order_id, 0))
        from eligible_parent_orders order by order_id
      ),
      eligible as materialized (
        select item.id, item.cashback_amount
        from cashback_items item
        inner join cashback_claims claim on claim.id = item.claim_id
        cross join (select count(*) from order_locks) locked
        where claim.user_id = ${userId}
          and item.state = 'available'
          and item.source_currency = 'USD'
          and item.cashback_amount is not null
          and item.cashback_amount >= 0
          and item.cashback_amount <> 'NaN'::numeric
        order by item.id
        for update of item
      ),
      totals as (
        select count(*)::integer as item_count,
          coalesce(sum(cashback_amount), 0) as requested_amount_usd
        from eligible
      ),
      reservation_guard as (
        select totals.item_count, totals.requested_amount_usd, setting.version_id as minimum_setting_version_id
        from totals
        cross join allocation_stats allocations
        cross join admin_actions_api.business_setting_current_safe setting
        where setting.setting_code='minimum_withdrawal_usd'
          and setting.version_id=${minimumVersionId}
          and totals.item_count > 0
          and totals.requested_amount_usd >= setting.numeric_value
          and allocations.input_count between 1 and 5
          and allocations.method_count = allocations.input_count
          and allocations.distinct_method_count = allocations.input_count
          and allocations.allocations_valid
          and allocations.allocation_total = totals.requested_amount_usd
          and (
            ${expectedAmountUsd === null}
            or totals.requested_amount_usd = cast(${expectedAmountUsd ?? '0'} as numeric)
          )
          and not exists (
            select 1 from withdrawal_requests active_request
            where active_request.user_id = ${userId}
              and active_request.status in ('requested', 'processing')
          )
      ),
      created_request as (
        insert into withdrawal_requests (
          user_id,
          status,
          allocation_model,
          requested_amount_usd,
          payout_method,
          minimum_withdrawal_setting_version_id,
          customer_idempotency_key
        )
        select ${userId}, 'requested', 'split',
          guard.requested_amount_usd, 'allocations', guard.minimum_setting_version_id,
          ${idempotencyKey}
        from reservation_guard guard
        returning id, status, requested_amount_usd
      ),
      inserted_allocations as (
        insert into withdrawal_payout_allocations (
          withdrawal_request_id,
          payment_method_id,
          method_code_snapshot,
          method_display_name_snapshot,
          payout_currency_snapshot,
          destination_type_snapshot,
          destination_data,
          amount_usd,
          state
        )
        select
          request.id,
          allocation.payment_method_id,
          allocation.code,
          allocation.display_name,
          allocation.payout_currency,
          allocation.destination_type,
          allocation.destination_data,
          allocation.amount_usd,
          'pending'
        from created_request request
        cross join selected_methods allocation
        returning id
      ),
      reserved_items as (
        update cashback_items item
        set state = 'reserved_for_withdrawal', updated_at = now()
        from eligible, created_request
        where item.id = eligible.id and item.state = 'available'
        returning item.id, item.cashback_amount
      ),
      inserted_mappings as (
        insert into withdrawal_request_items (
          withdrawal_request_id,
          cashback_item_id,
          cashback_amount_usd
        )
        select request.id, item.id, item.cashback_amount
        from created_request request
        cross join reserved_items item
        returning cashback_item_id
      ),
      reservation_assertion as (
        select 1 / case
          when request.id is null then 1
          when (select count(*) from reserved_items) = guard.item_count
            and (select count(*) from inserted_mappings) = guard.item_count
            and (select count(*) from inserted_allocations) = allocations.input_count
          then 1 else 0 end as safety_check
        from (select 1) singleton
        left join reservation_guard guard on true
        left join created_request request on true
        cross join allocation_stats allocations
      )
      select
        request.id as withdrawal_request_id,
        request.status,
        request.requested_amount_usd,
        guard.item_count
      from created_request request
      cross join reservation_guard guard
      where (select safety_check from reservation_assertion) = 1
      `)
    } else {
      if (destination === null) {
        throw new Error('Legacy payout destination is missing.')
      }
      reservation = await db.execute<ReservationRow>(sql`
    with eligible_parent_orders as materialized (
      select distinct claim.order_id
      from cashback_items item
      inner join cashback_claims claim on claim.id = item.claim_id
      where claim.user_id = ${userId} and item.state = 'available'
      order by claim.order_id
    ),
    order_locks as materialized (
      select pg_advisory_xact_lock(hashtextextended('order-reconciliation:' || order_id, 0))
      from eligible_parent_orders order by order_id
    ),
    eligible as materialized (
      select
        item.id,
        item.cashback_amount
      from cashback_items item
      inner join cashback_claims claim on claim.id = item.claim_id
      cross join (select count(*) from order_locks) locked
      where claim.user_id = ${userId}
        and item.state = 'available'
        and item.source_currency = 'USD'
        and item.cashback_amount is not null
        and item.cashback_amount >= 0
        and item.cashback_amount <> 'NaN'::numeric
      order by item.id
      for update of item
    ),
    totals as (
      select
        count(*)::integer as item_count,
        coalesce(sum(cashback_amount), 0) as requested_amount_usd
      from eligible
    ),
    reservation_guard as (
      select totals.item_count, totals.requested_amount_usd, setting.version_id as minimum_setting_version_id
      from totals
      cross join admin_actions_api.business_setting_current_safe setting
      where setting.setting_code='minimum_withdrawal_usd'
        and setting.version_id=${minimumVersionId}
        and item_count > 0
        and requested_amount_usd >= setting.numeric_value
        and (
          ${expectedAmountUsd === null}
          or requested_amount_usd = cast(${expectedAmountUsd ?? '0'} as numeric)
        )
        and not exists (
          select 1
          from withdrawal_requests active_request
          where active_request.user_id = ${userId}
            and active_request.status in ('requested', 'processing')
        )
    ),
    created_request as (
      insert into withdrawal_requests (
        user_id,
        status,
        requested_amount_usd,
        payout_method,
        wallet_address,
        wallet_network,
        phone_number,
        mobile_operator,
        minimum_withdrawal_setting_version_id,
        customer_idempotency_key
      )
      select
        ${userId},
        'requested',
        guard.requested_amount_usd,
        ${destination.payoutMethod},
        ${destination.walletAddress},
        ${destination.walletNetwork},
        ${destination.phoneNumber},
        ${destination.mobileOperator},
        guard.minimum_setting_version_id,
        ${idempotencyKey}
      from reservation_guard guard
      returning id, status, requested_amount_usd
    ),
    reserved_items as (
      update cashback_items item
      set
        state = 'reserved_for_withdrawal',
        updated_at = now()
      from eligible, created_request
      where item.id = eligible.id
        and item.state = 'available'
      returning item.id, item.cashback_amount
    ),
    inserted_mappings as (
      insert into withdrawal_request_items (
        withdrawal_request_id,
        cashback_item_id,
        cashback_amount_usd
      )
      select
        request.id,
        item.id,
        item.cashback_amount
      from created_request request
      cross join reserved_items item
      returning cashback_item_id
    ),
    reservation_assertion as (
      select
        1 / case
          when request.id is null then 1
          when (select count(*) from reserved_items) = guard.item_count
            and (select count(*) from inserted_mappings) = guard.item_count
          then 1
          else 0
        end as safety_check
      from (select 1) singleton
      left join reservation_guard guard on true
      left join created_request request on true
    )
    select
      request.id as withdrawal_request_id,
      request.status,
      request.requested_amount_usd,
      guard.item_count
    from created_request request
    cross join reservation_guard guard
    where (select safety_check from reservation_assertion) = 1
    `)
    }
  } catch (error) {
    const replayAfterConflict = await existingIdempotentWithdrawal(userId, idempotencyKey, env)
    if (replayAfterConflict) {
      return {
        successful: true,
        result: 'requested',
        withdrawalRequestId: replayAfterConflict.withdrawal_request_id,
        requestedAmountUsd: replayAfterConflict.requested_amount_usd,
        reservedItemCount: replayAfterConflict.item_count,
        availableUsd: '0',
        minimumUsd,
        remainingUsd: '0',
      }
    }
    if (await hasActiveWithdrawalRequest(userId, env)) {
      const balance = await getUserUsdCashbackBalance(userId, env)
      return {
        successful: false,
        result: 'active_request',
        withdrawalRequestId: null,
        requestedAmountUsd: null,
        reservedItemCount: 0,
        availableUsd: balance.availableUsd,
        minimumUsd: balance.minimumWithdrawalUsd,
        remainingUsd: balance.remainingToMinimumUsd,
      }
    }

    throw error
  }
  const created = reservation.rows[0]

  if (created?.status === 'requested') {
    return {
      successful: true,
      result: 'requested',
      withdrawalRequestId: created.withdrawal_request_id,
      requestedAmountUsd: created.requested_amount_usd,
      reservedItemCount: created.item_count,
      availableUsd: '0',
      minimumUsd,
      remainingUsd: '0',
    }
  }

  const balance = await getUserUsdCashbackBalance(userId, env)
  if (await hasActiveWithdrawalRequest(userId, env)) {
    return {
      successful: false,
      result: 'active_request',
      withdrawalRequestId: null,
      requestedAmountUsd: null,
      reservedItemCount: 0,
      availableUsd: balance.availableUsd,
      minimumUsd: balance.minimumWithdrawalUsd,
      remainingUsd: balance.remainingToMinimumUsd,
    }
  }

  const noAvailableBalance = isZeroDecimal(balance.availableUsd)

  return {
    successful: false,
    result: noAvailableBalance
      ? 'no_available_balance'
      : balance.canRequestWithdrawal && expectedAmountUsd !== null
        ? allocations !== null
          && normalizeExactUsd(balance.availableUsd)
            === normalizeExactUsd(expectedAmountUsd)
          ? 'invalid_allocations'
          : 'balance_changed'
        : 'below_minimum',
    withdrawalRequestId: null,
    requestedAmountUsd: null,
    reservedItemCount: 0,
    availableUsd: balance.availableUsd,
    minimumUsd: balance.minimumWithdrawalUsd,
    remainingUsd: balance.remainingToMinimumUsd,
  }
}

export async function releaseWithdrawalRequest(
  withdrawalRequestId: number,
  releaseStatus: WithdrawalReleaseStatus,
  env: DatabaseEnv,
): Promise<ReleaseWithdrawalRequestResult> {
  const requestId = normalizePositiveId(
    withdrawalRequestId,
    'withdrawalRequestId',
  )
  const timestampAssignment =
    releaseStatus === 'rejected'
      ? sql`rejected_at = now(),`
      : sql`cancelled_at = now(),`
  const db = createDatabase(env)
  const released = await db.execute<ReleaseRow>(sql`
    with target_request as materialized (
      select id, status
      from withdrawal_requests
      where id = ${requestId}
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
    mapping_totals as (
      select count(*)::integer as item_count
      from mapped_items
    ),
    release_guard as (
      select request.id, totals.item_count
      from target_request request
      cross join mapping_totals totals
      where request.status = 'requested'
        and totals.item_count > 0
    ),
    released_items as (
      update cashback_items item
      set
        state = 'available',
        updated_at = now()
      from mapped_items mapped, release_guard guard
      where item.id = mapped.id
        and item.state = 'reserved_for_withdrawal'
      returning item.id
    ),
    release_assertion as (
      select
        1 / case
          when guard.id is null then 1
          when (select count(*) from released_items) = guard.item_count
          then 1
          else 0
        end as safety_check
      from (select 1) singleton
      left join release_guard guard on true
    ),
    released_request as (
      update withdrawal_requests request
      set
        status = ${releaseStatus},
        ${timestampAssignment}
        updated_at = now()
      from release_guard guard
      where request.id = guard.id
        and (select safety_check from release_assertion) = 1
      returning request.id, request.status, guard.item_count
    )
    select
      id as withdrawal_request_id,
      status,
      item_count as released_item_count
    from released_request
  `)
  const release = released.rows[0]

  if (release && isFinalReleaseStatus(release.status)) {
    return {
      withdrawalRequestId: release.withdrawal_request_id,
      status: release.status,
      releasedItemCount: release.released_item_count,
      alreadyReleased: false,
    }
  }

  const [existingRequest] = await db
    .select({ status: withdrawalRequests.status })
    .from(withdrawalRequests)
    .where(eq(withdrawalRequests.id, requestId))
    .limit(1)

  if (existingRequest && isFinalReleaseStatus(existingRequest.status)) {
    return {
      withdrawalRequestId: requestId,
      status: existingRequest.status,
      releasedItemCount: 0,
      alreadyReleased: true,
    }
  }

  if (!existingRequest) {
    throw new Error('Withdrawal request was not found.')
  }

  throw new Error('Withdrawal request cannot be released.')
}
