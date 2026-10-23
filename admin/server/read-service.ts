import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { normalizeExactDecimalResult } from '../../src/cashback/balance'
import { multiplyExactDecimalByBasisPoints } from '../../src/history/service'
import { providerSupportedCountryCodes } from '../../src/countries/catalog'
import { describeWithdrawalProcessingEligibility, describeWithdrawalRejectionEligibility } from './withdrawal-read-model'
import {
  describeAllocationReconciliation,
  describeWithdrawalAllocationConsistency,
  type SafeWithdrawalAllocation,
} from './withdrawal-allocation-read-model'

export interface AdminReadEnv extends DatabaseEnv {
  ALIEXPRESS_SHIP_TO_COUNTRY?: string
}

export interface PageInput {
  page: number
  limit: number
  search?: string
  status?: string
  userId?: number
  providerStatus?: string
  cashbackState?: string
  fundingState?: string
  withdrawalState?: string
  syncAgeHours?: number
  financiallyLocked?: boolean
  needsReview?: boolean
}

export const ADMIN_ORDER_STATUSES = [
  'awaiting_order',
  'pending',
  'cancelled',
  'expired_unverified',
] as const

export const ADMIN_WITHDRAWAL_STATUSES = [
  'requested',
  'processing',
  'paid',
  'rejected',
  'cancelled',
  'failed',
] as const

export interface PageResult<T> {
  items: T[]
  page: number
  limit: number
  total: number
}

function decimal(value: unknown): string {
  return normalizeExactDecimalResult(value, '0')
}

export const FUNDING_DRAFT_STALE_DAYS = 7

export interface FundingListInput extends PageInput {
  currency?: string
  createdFrom?: string
  createdTo?: string
  confirmedFrom?: string
  confirmedTo?: string
  stale?: boolean
  readiness?: 'ready' | 'blocked' | 'stale'
}

function compactDecimal(value: unknown): string {
  const exact = decimal(value)
  return exact.includes('.') ? exact.replace(/0+$/, '').replace(/\.$/, '') : exact
}

function count(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  throw new Error('Database count result is invalid.')
}

function bool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  throw new Error('Database boolean result is invalid.')
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error('Database timestamp is invalid.')
  return date.toISOString()
}

function requiredIso(value: unknown): string {
  const result = iso(value)
  if (result === null) throw new Error('Required database timestamp is missing.')
  return result
}

export function maskIdentifier(value: string | null | undefined): string {
  const normalized = value?.trim() ?? ''
  if (!normalized) return 'Unavailable'
  const bullet = '\u{2022}'
  return `${bullet.repeat(4)}${normalized.slice(-4).padStart(4, bullet)}`
}

export function mapDashboardMetrics(row: Record<string, unknown>) {
  return {
    customers: count(row.customers ?? 0),
    parentOrders: count(row.parent_orders ?? 0),
    pendingUsd: decimal(row.pending_usd),
    waitingFundingUsd: decimal(row.waiting_usd),
    availableUsd: decimal(row.available_usd),
    reservedUsd: decimal(row.reserved_usd),
    activeWithdrawals: count(row.active_withdrawals ?? 0),
    notificationQueue: count(row.notification_queue ?? 0),
  }
}

export function mapOrderRow(row: Record<string, unknown>) {
  return {
    orderId: String(row.order_id),
    customer: maskIdentifier(String(row.telegram_user_id)),
    submittedAt: iso(row.claimed_at),
    status: String(row.status),
    affiliateOrderCount: count(row.affiliate_order_count),
    itemCount: count(row.item_count),
    pendingUsd: decimal(row.pending_usd),
    waitingFundingUsd: decimal(row.waiting_usd),
    availableUsd: decimal(row.available_usd),
    reservedUsd: decimal(row.reserved_usd),
    paidUsd: decimal(row.paid_usd),
    providerAmountUsd: row.provider_amount_usd == null ? null : decimal(row.provider_amount_usd),
    providerEstimatedCommissionUsd: row.provider_estimated_commission_usd == null ? null : decimal(row.provider_estimated_commission_usd),
    estimatedCustomerCashbackUsd: row.estimated_customer_cashback_usd == null ? null : decimal(row.estimated_customer_cashback_usd),
    commissionRates: row.commission_rates == null ? [] : String(row.commission_rates).split(', '),
    providerStatuses: row.provider_statuses == null ? [] : String(row.provider_statuses).split(', '),
    lastSyncedAt: iso(row.last_synced_at),
    financiallyLocked: bool(row.financially_locked ?? false),
    needsReview: bool(row.needs_review ?? false),
    consistencyState: bool(row.needs_review ?? false)
      ? 'Needs review'
      : bool(row.financially_locked ?? false) ? 'Financially locked' : 'Healthy',
  }
}

function offset(input: PageInput): number {
  return (input.page - 1) * input.limit
}

export async function getDashboardMetrics(env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from users) as customers,
      (select count(*)::int from cashback_claims) as parent_orders,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'pending' and source_currency = 'USD') as pending_usd,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'settled_waiting_withdrawal' and source_currency = 'USD') as waiting_usd,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'available' and source_currency = 'USD') as available_usd,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'reserved_for_withdrawal' and source_currency = 'USD') as reserved_usd,
      (select count(*)::int from withdrawal_requests where status in ('requested', 'processing')) as active_withdrawals,
      (select count(*)::int from customer_notification_outbox where status in ('pending', 'sending')) as notification_queue
  `)
  const row = result.rows[0] ?? {}
  return mapDashboardMetrics(row)
}

export async function listOrders(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const search = input.search?.trim() ?? ''
  const pattern = `%${search}%`
  const status = input.status ?? ''
  const userId = input.userId ?? 0
  const providerStatus = input.providerStatus ?? ''
  const cashbackState = input.cashbackState ?? ''
  const fundingState = input.fundingState ?? ''
  const withdrawalState = input.withdrawalState ?? ''
  const syncAgeHours = input.syncAgeHours ?? 0
  const financiallyLocked = input.financiallyLocked ?? false
  const needsReview = input.needsReview ?? false
  const totalResult = await db.execute<Record<string, unknown>>(sql`
    select count(*)::int as total from cashback_claims
    where (${search === ''} or order_id = ${search} or exists (
        select 1 from affiliate_orders ao where ao.order_id=cashback_claims.order_id and ao.sub_order_id=${search}
      ))
      and (${status === ''} or status = ${status})
      and (${input.userId === undefined} or user_id = ${userId})
      and (${providerStatus === ''} or exists (select 1 from affiliate_orders ao where ao.order_id=cashback_claims.order_id and ao.order_status=${providerStatus}))
      and (${cashbackState === ''} or exists (select 1 from cashback_items ci where ci.claim_id=cashback_claims.id and ci.state=${cashbackState}))
      and (${fundingState === ''} or exists (select 1 from cashback_items ci join funding_batch_items fbi on fbi.cashback_item_id=ci.id join funding_batches fb on fb.id=fbi.funding_batch_id where ci.claim_id=cashback_claims.id and fb.status=${fundingState}))
      and (${withdrawalState === ''} or exists (select 1 from cashback_items ci join withdrawal_request_items wri on wri.cashback_item_id=ci.id join withdrawal_requests wr on wr.id=wri.withdrawal_request_id where ci.claim_id=cashback_claims.id and wr.status=${withdrawalState}))
      and (${input.syncAgeHours === undefined} or exists (select 1 from affiliate_orders ao where ao.order_id=cashback_claims.order_id and ao.last_synced_at < now() - (${syncAgeHours}::text || ' hours')::interval))
      and (${input.financiallyLocked === undefined} or exists (select 1 from cashback_items ci where ci.claim_id=cashback_claims.id and ci.state in ('available','reserved_for_withdrawal','paid')) = ${financiallyLocked})
      and (${input.needsReview === undefined} or exists (select 1 from cashback_items ci join affiliate_orders ao on ao.sub_order_id=ci.sub_order_id where ci.claim_id=cashback_claims.id and ao.order_status='Invalid' and ci.state in ('available','reserved_for_withdrawal','paid')) = ${needsReview})
  `)
  const result = await db.execute<Record<string, unknown>>(sql`
    select c.order_id, c.status, c.claimed_at, u.telegram_user_id,
      ao.affiliate_order_count, ao.provider_statuses, ao.last_synced_at,
      ao.provider_amount_usd, ao.provider_estimated_commission_usd,
      ao.estimated_customer_cashback_usd, ao.commission_rates,
      item.item_count, item.pending_usd, item.waiting_usd, item.available_usd,
      item.reserved_usd, item.paid_usd, item.financially_locked, item.needs_review
    from cashback_claims c
    inner join users u on u.id = c.user_id
    cross join lateral (
      select count(*)::int as affiliate_order_count,
        string_agg(distinct order_status, ', ' order by order_status) as provider_statuses,
        max(last_synced_at) as last_synced_at,
        sum(ao.paid_amount) filter (where ao.settled_currency='USD')::text as provider_amount_usd,
        sum(ao.estimated_paid_commission) filter (where ao.settled_currency='USD')::text as provider_estimated_commission_usd,
        sum(ao.estimated_paid_commission * ci.customer_share_bps / 10000)
          filter (where ao.settled_currency='USD' and ao.order_status in ('Payment Completed','Buyer Confirmed Receipt') and ci.state='pending')::text
          as estimated_customer_cashback_usd,
        string_agg(distinct ao.commission_rate, ', ' order by ao.commission_rate) as commission_rates
      from affiliate_orders ao
      left join cashback_items ci on ci.sub_order_id=ao.sub_order_id and ci.claim_id=c.id
      where ao.order_id = c.order_id
    ) ao
    cross join lateral (
      select count(*)::int as item_count,
        coalesce(sum(cashback_amount) filter (where state = 'pending' and source_currency = 'USD'), 0)::text as pending_usd,
        coalesce(sum(cashback_amount) filter (where state = 'settled_waiting_withdrawal' and source_currency = 'USD'), 0)::text as waiting_usd,
        coalesce(sum(cashback_amount) filter (where state = 'available' and source_currency = 'USD'), 0)::text as available_usd,
        coalesce(sum(cashback_amount) filter (where state = 'reserved_for_withdrawal' and source_currency = 'USD'), 0)::text as reserved_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'paid' and ci.source_currency = 'USD'), 0)::text as paid_usd,
        coalesce(bool_or(ci.state in ('available','reserved_for_withdrawal','paid')),false) as financially_locked,
        coalesce(bool_or(ao.order_status='Invalid' and ci.state in ('available','reserved_for_withdrawal','paid')),false) as needs_review
      from cashback_items ci left join affiliate_orders ao on ao.sub_order_id=ci.sub_order_id
      where ci.claim_id = c.id
    ) item
    where (${search === ''} or c.order_id = ${search} or exists (select 1 from affiliate_orders ao where ao.order_id=c.order_id and ao.sub_order_id=${search}))
      and (${status === ''} or c.status = ${status})
      and (${input.userId === undefined} or c.user_id = ${userId})
      and (${providerStatus === ''} or exists (select 1 from affiliate_orders ao where ao.order_id=c.order_id and ao.order_status=${providerStatus}))
      and (${cashbackState === ''} or exists (select 1 from cashback_items ci where ci.claim_id=c.id and ci.state=${cashbackState}))
      and (${fundingState === ''} or exists (select 1 from cashback_items ci join funding_batch_items fbi on fbi.cashback_item_id=ci.id join funding_batches fb on fb.id=fbi.funding_batch_id where ci.claim_id=c.id and fb.status=${fundingState}))
      and (${withdrawalState === ''} or exists (select 1 from cashback_items ci join withdrawal_request_items wri on wri.cashback_item_id=ci.id join withdrawal_requests wr on wr.id=wri.withdrawal_request_id where ci.claim_id=c.id and wr.status=${withdrawalState}))
      and (${input.syncAgeHours === undefined} or exists (select 1 from affiliate_orders ao where ao.order_id=c.order_id and ao.last_synced_at < now() - (${syncAgeHours}::text || ' hours')::interval))
      and (${input.financiallyLocked === undefined} or item.financially_locked = ${financiallyLocked})
      and (${input.needsReview === undefined} or item.needs_review = ${needsReview})
    order by c.claimed_at desc, c.id desc
    limit ${input.limit} offset ${offset(input)}
  `)
  return {
    items: result.rows.map(mapOrderRow),
    page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0),
  }
}

export async function getOrderDetail(orderId: string, env: AdminReadEnv) {
  const db = createDatabase(env)
  const providerCountries = sql.join(providerSupportedCountryCodes().map((code) => sql`${code}`), sql`, `)
  const claimResult = await db.execute<Record<string, unknown>>(sql`
    select c.order_id, c.status, c.claimed_at, c.updated_at, u.telegram_user_id
    from cashback_claims c inner join users u on u.id = c.user_id
    where c.order_id = ${orderId} limit 1
  `)
  const claim = claimResult.rows[0]
  if (!claim) return null
  const itemsResult = await db.execute<Record<string, unknown>>(sql`
    select ci.id, ci.sub_order_id, ci.state, ci.cashback_amount::text,
      ci.source_currency, ci.source_commission::text, ci.customer_share_bps,
      ci.settled_at, ci.funded_at, ci.paid_at, ci.cancelled_at, ci.reversed_at,
      ci.created_at as item_created_at, ci.updated_at as item_updated_at,
      ao.order_id as provider_parent_order_id, ao.order_status, ao.first_seen_at,
      ao.last_synced_at, ao.tracking_id, ao.ship_to_country,
      ao.settled_currency as provider_currency, ao.paid_amount::text as provider_amount,
      ao.estimated_paid_commission::text as provider_estimated_commission,
      ao.commission_rate, ao.estimated_finished_commission::text as provider_settled_commission,
      ao.completed_settlement_time,
      fb.id as funding_batch_id, fb.status as funding_status,
      wr.id as withdrawal_id, wr.status as withdrawal_status,
      case when ci.state in ('available','reserved_for_withdrawal','paid') then 'committed'
        when ci.state='settled_waiting_withdrawal' then 'settlement_snapshot'
        else 'provisional' end as financial_lock_level,
      array_remove(array[
        case when ao.order_id is distinct from c.order_id then 'Parent/sub-order relationship mismatch' end,
        case when ao.tracking_id is distinct from 'bot' or ao.ship_to_country not in (${providerCountries}) then 'Tracking or country mismatch' end,
        case when ao.order_status='Invalid' and ci.state in ('available','reserved_for_withdrawal','paid') then 'Provider reversal requires financial reconciliation' end,
        case when ci.state in ('available','reserved_for_withdrawal','paid') and fb.id is null then 'Committed cashback is missing confirmed funding' end,
        case when ci.state='reserved_for_withdrawal' and coalesce(wr.status,'') not in ('requested','processing') then 'Reserved cashback is missing an active withdrawal' end,
        case when ci.state='paid' and coalesce(wr.status,'') <> 'paid' then 'Paid cashback is missing completed withdrawal history' end
      ],null) as consistency_warnings
    from cashback_items ci
    inner join cashback_claims c on c.id = ci.claim_id
    left join affiliate_orders ao on ao.sub_order_id = ci.sub_order_id
    left join funding_batch_items fbi on fbi.cashback_item_id=ci.id
    left join funding_batches fb on fb.id=fbi.funding_batch_id and fb.status='confirmed'
    left join lateral (
      select wr.id,wr.status from withdrawal_request_items wri
      join withdrawal_requests wr on wr.id=wri.withdrawal_request_id
      where wri.cashback_item_id=ci.id order by wr.id desc limit 1
    ) wr on true
    where c.order_id = ${orderId}
    order by ci.id
  `)
  const resyncHistory = await db.execute<Record<string, unknown>>(sql`
    select actor_email, actor_role, request_id, reason, result_code,
      claim_before, claim_after, changed_order_count, items_created,
      items_settled, items_cancelled, items_reversed, settlement_issues,
      warnings, changed_fields, started_at, completed_at
    from admin_actions_api.order_resync_action_safe
    where parent_order_id = ${orderId}
    order by started_at desc, request_id desc
    limit 25
  `)
  const latestStartedAt = resyncHistory.rows[0]?.started_at
  const manualResyncAvailableAt = latestStartedAt == null
    ? null
    : new Date(new Date(String(latestStartedAt)).getTime() + 60_000).toISOString()
  return {
    orderId: String(claim.order_id), customer: maskIdentifier(String(claim.telegram_user_id)),
    status: String(claim.status), submittedAt: iso(claim.claimed_at), updatedAt: iso(claim.updated_at),
    items: itemsResult.rows.map((row, index) => ({
      number: index + 1, subOrderId: String(row.sub_order_id), state: String(row.state),
      amount: row.cashback_amount === null ? null : decimal(row.cashback_amount),
      sourceCurrency: row.source_currency === null ? null : String(row.source_currency),
      aliExpressStatus: row.order_status === null ? null : String(row.order_status),
      providerCurrency: row.provider_currency === null ? null : String(row.provider_currency),
      providerAmount: row.provider_amount === null ? null : decimal(row.provider_amount),
      providerEstimatedCommission: row.provider_estimated_commission === null ? null : decimal(row.provider_estimated_commission),
      estimatedCustomerCashback: row.provider_estimated_commission === null || row.provider_currency !== 'USD'
        || row.state !== 'pending' || !['Payment Completed','Buyer Confirmed Receipt'].includes(String(row.order_status))
        ? null : compactDecimal(multiplyExactDecimalByBasisPoints(decimal(row.provider_estimated_commission), count(row.customer_share_bps))),
      customerShareBps: count(row.customer_share_bps),
      commissionRate: row.commission_rate === null ? null : String(row.commission_rate),
      providerSettledCommission: row.provider_settled_commission === null ? null : decimal(row.provider_settled_commission),
      completedSettlementAt: iso(row.completed_settlement_time),
      parentOrderId: row.provider_parent_order_id === null ? null : String(row.provider_parent_order_id),
      firstSeenAt: iso(row.first_seen_at), lastSyncedAt: iso(row.last_synced_at),
      fundingState: row.funding_status === null ? null : String(row.funding_status),
      withdrawalState: row.withdrawal_status === null ? null : String(row.withdrawal_status),
      financialLockLevel: String(row.financial_lock_level),
      consistencyWarnings: Array.isArray(row.consistency_warnings)
        ? row.consistency_warnings.map(String) : [],
      timeline: {
        itemCreatedAt: iso(row.item_created_at), itemUpdatedAt: iso(row.item_updated_at),
        settledAt: iso(row.settled_at), fundedAt: iso(row.funded_at), paidAt: iso(row.paid_at),
        cancelledAt: iso(row.cancelled_at), reversedAt: iso(row.reversed_at),
      },
    })),
    manualResyncAvailableAt,
    resyncHistory: resyncHistory.rows.map((row) => ({
      startedAt: requiredIso(row.started_at), completedAt: iso(row.completed_at),
      actor: row.actor_email === null ? 'Authenticated finance admin' : String(row.actor_email),
      actorRole: String(row.actor_role), requestId: String(row.request_id),
      reason: String(row.reason), resultCode: row.result_code === null ? 'IN_PROGRESS' : String(row.result_code),
      claimBefore: row.claim_before === null ? null : String(row.claim_before),
      claimAfter: row.claim_after === null ? null : String(row.claim_after),
      changedOrderCount: count(row.changed_order_count), itemsCreated: count(row.items_created),
      itemsSettled: count(row.items_settled), itemsCancelled: count(row.items_cancelled),
      itemsReversed: count(row.items_reversed), settlementIssues: count(row.settlement_issues),
      warnings: Array.isArray(row.warnings) ? row.warnings.map(String) : [],
      changedFields: Array.isArray(row.changed_fields) ? row.changed_fields.map(String) : [],
    })),
  }
}

export async function listWithdrawals(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const status = input.status ?? ''
  const userId = input.userId ?? 0
  const totalResult = await db.execute<Record<string, unknown>>(sql`
    select count(*)::int as total from withdrawal_requests
    where (${status === ''} or status = ${status})
      and (${input.userId === undefined} or user_id = ${userId})
  `)
  const result = await db.execute<Record<string, unknown>>(sql`
    select w.id, w.requested_amount_usd::text, w.payout_method, w.allocation_model, w.status, w.requested_at, w.updated_at,
      w.wallet_address, w.wallet_network, w.phone_number, w.mobile_operator, u.telegram_user_id,
      item.item_count, allocation.allocation_count, allocation.method_summary
    from withdrawal_requests w
    inner join users u on u.id = w.user_id
    cross join lateral (
      select count(*)::int as item_count from withdrawal_request_items where withdrawal_request_id = w.id
    ) item
    cross join lateral (
      select count(*)::int as allocation_count,
        string_agg(method_display_name_snapshot, ', ' order by id) as method_summary
      from withdrawal_payout_allocations where withdrawal_request_id = w.id
    ) allocation
    where (${status === ''} or w.status = ${status})
      and (${input.userId === undefined} or w.user_id = ${userId})
    order by w.requested_at desc, w.id desc
    limit ${input.limit} offset ${offset(input)}
  `)
  return {
    items: result.rows.map((row) => ({
      id: count(row.id), amountUsd: decimal(row.requested_amount_usd), method: String(row.payout_method), status: String(row.status),
      requestedAt: iso(row.requested_at), updatedAt: iso(row.updated_at), customer: maskIdentifier(String(row.telegram_user_id)),
      destination: row.allocation_model === 'split' ? `${count(row.allocation_count)} masked destinations` : maskIdentifier(row.payout_method === 'usdt_wallet' ? String(row.wallet_address ?? '') : String(row.phone_number ?? '')),
      network: row.wallet_network === null ? null : String(row.wallet_network), operator: row.mobile_operator === null ? null : String(row.mobile_operator),
      itemCount: count(row.item_count), allocationCount: count(row.allocation_count),
      methodSummary: row.method_summary === null ? null : String(row.method_summary),
    })),
    page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0),
  }
}

export async function getWithdrawalDetail(id: number, env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select w.id, w.requested_amount_usd::text, w.payout_method, w.allocation_model, w.status, w.requested_at, w.updated_at, w.processing_at, w.rejected_at,
      w.wallet_address, w.wallet_network, w.phone_number, w.mobile_operator, u.telegram_user_id,
      item.item_count, item.owner_mismatch_count, item.reserved_count, item.available_count, item.other_active_mapping_count,
      item.mapped_total::text as mapped_snapshot_total,
      item.current_total::text as mapped_current_total,
      item.reserved_total::text as reserved_cashback_total,
      item.mapped_total = w.requested_amount_usd and w.requested_amount_usd > 0
        and w.requested_amount_usd < 'Infinity'::numeric as mapped_total_matches,
      item.amounts_valid,
      exists (select 1 from withdrawal_payouts p where p.withdrawal_request_id = w.id) as payout_exists,
      w.payout_method in ('usdt_wallet', 'mobile_topup') as legacy_supported_method,
      case when w.payout_method = 'usdt_wallet' then
        length(btrim(coalesce(w.wallet_address, ''))) >= 8 and length(btrim(coalesce(w.wallet_network, ''))) >= 2
      when w.payout_method = 'mobile_topup' then length(btrim(coalesce(w.phone_number, ''))) >= 6
      else false end as legacy_destination_complete
    from withdrawal_requests w inner join users u on u.id = w.user_id
    cross join lateral (
      select count(*)::int as item_count,
        count(*) filter (where c.user_id is distinct from w.user_id)::int as owner_mismatch_count,
        count(*) filter (where ci.state = 'reserved_for_withdrawal')::int as reserved_count,
        count(*) filter (where ci.state = 'available')::int as available_count,
        count(*) filter (where exists (
          select 1 from withdrawal_request_items om
          inner join withdrawal_requests ow on ow.id = om.withdrawal_request_id
          where om.cashback_item_id = ci.id and ow.id <> w.id
            and ow.status in ('requested', 'processing')
        ))::int as other_active_mapping_count,
        coalesce(sum(m.cashback_amount_usd), 0) as mapped_total,
        coalesce(sum(ci.cashback_amount), 0) as current_total,
        coalesce(sum(ci.cashback_amount) filter (
          where ci.state = 'reserved_for_withdrawal' and ci.source_currency = 'USD'
        ), 0) as reserved_total,
        coalesce(bool_and(coalesce(ci.source_currency = 'USD' and ci.cashback_amount >= 0
          and ci.cashback_amount <> 'NaN'::numeric and m.cashback_amount_usd >= 0
          and m.cashback_amount_usd <> 'NaN'::numeric
          and ci.cashback_amount < 'Infinity'::numeric and m.cashback_amount_usd < 'Infinity'::numeric
          and ci.cashback_amount is not distinct from m.cashback_amount_usd, false)), false) as amounts_valid
      from withdrawal_request_items m
      inner join cashback_items ci on ci.id = m.cashback_item_id
      inner join cashback_claims c on c.id = ci.claim_id
      where m.withdrawal_request_id = w.id
    ) item
    where w.id = ${id} limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  const mappedItems = await db.execute<Record<string, unknown>>(sql`
    select ci.state, m.cashback_amount_usd::text as snapshot_amount,
      ci.cashback_amount::text as current_amount, ci.source_currency
    from withdrawal_request_items m
    inner join cashback_items ci on ci.id = m.cashback_item_id
    where m.withdrawal_request_id = ${id} order by ci.id
  `)
  const allocations = await db.execute<Record<string, unknown>>(sql`
    select a.id, a.withdrawal_request_id, a.method_code_snapshot, a.method_display_name_snapshot,
      a.payout_currency_snapshot, a.destination_type_snapshot, a.amount_usd::text, a.state,
      a.created_at, a.updated_at, a.processing_at, a.paid_at, a.failed_at, a.cancelled_at,
      evidence.actual_payout_amount, evidence.actual_payout_currency, evidence.evidence_type,
      evidence.masked_external_reference, evidence.exchange_rate,
      evidence.exchange_rate_source, evidence.exchange_rate_quoted_at, evidence.actor_type,
      evidence.actor_email_safe, evidence.paid_at as evidence_paid_at,
      failure.failure_category, failure.reason as failure_reason,
      failure.actor_email_safe as failure_actor_email_safe,
      failure.request_id as failure_request_id, failure.failed_at as failure_recorded_at,
      coalesce(retry.retry_count, 0)::int as retry_count,
      supersedes.replacement_allocation_id as supersedes_allocation_id,
      superseded.original_allocation_id as superseded_by_allocation_id,
      case
        when a.destination_type_snapshot = 'usdt_wallet' then
          left(coalesce(a.destination_data->>'walletAddress',''), 3)
            || repeat(chr(8226), 8)
            || right(coalesce(a.destination_data->>'walletAddress',''), 3)
        when a.destination_type_snapshot = 'mobile_topup' then
          left(coalesce(a.destination_data->>'phoneNumber',''), 2)
            || repeat(chr(8226), 6)
            || right(coalesce(a.destination_data->>'phoneNumber',''), 2)
        when a.destination_type_snapshot = 'account_identifier' then
          repeat(chr(8226), 4) || right(coalesce(a.destination_data->>'accountIdentifier',''), 4)
        when a.destination_type_snapshot = 'manual_payout' then repeat(chr(8226), 8)
        else 'Unavailable'
      end as masked_destination,
      case when a.destination_type_snapshot='usdt_wallet' then a.destination_data->>'walletNetwork'
        when a.destination_type_snapshot='mobile_topup' then a.destination_data->>'mobileOperator'
        else null end as destination_context
      ,case when a.destination_type_snapshot='usdt_wallet' then 'Wallet'
        when a.destination_type_snapshot='mobile_topup' then 'Phone'
        when a.destination_type_snapshot='account_identifier' then 'Account identifier'
        else 'Destination' end as destination_label
      ,case when a.destination_type_snapshot='usdt_wallet' then 'Network'
        when a.destination_type_snapshot='mobile_topup' then 'Operator'
        else null end as destination_context_label
      ,a.amount_usd > 0 and a.amount_usd < 'Infinity'::numeric
        and a.amount_usd <> 'NaN'::numeric as amount_valid
      ,a.method_code_snapshot ~ '^[a-z][a-z0-9_]{1,31}$'
        and length(btrim(a.method_display_name_snapshot)) between 1 and 80
        and a.method_display_name_snapshot !~ '[[:cntrl:]]'
        and a.payout_currency_snapshot ~ '^[A-Z0-9]{3,12}$'
        and a.destination_type_snapshot in ('usdt_wallet','mobile_topup','account_identifier','manual_payout')
        as method_snapshot_valid
      ,case
        when a.destination_type_snapshot='usdt_wallet' then
          jsonb_typeof(a.destination_data)='object'
          and a.destination_data ?& array['walletNetwork','walletAddress']
          and a.destination_data - array['walletNetwork','walletAddress'] = '{}'::jsonb
          and length(btrim(coalesce(a.destination_data->>'walletNetwork',''))) between 2 and 64
          and length(btrim(coalesce(a.destination_data->>'walletAddress',''))) between 8 and 256
          and (a.destination_data->>'walletAddress') !~ '[[:space:]]'
        when a.destination_type_snapshot='mobile_topup' then
          jsonb_typeof(a.destination_data)='object'
          and a.destination_data ?& array['phoneNumber','mobileOperator']
          and a.destination_data - array['phoneNumber','mobileOperator'] = '{}'::jsonb
          and length(btrim(coalesce(a.destination_data->>'phoneNumber',''))) between 6 and 32
          and length(btrim(coalesce(a.destination_data->>'mobileOperator',''))) between 1 and 100
        when a.destination_type_snapshot='account_identifier' then
          jsonb_typeof(a.destination_data)='object'
          and a.destination_data ? 'accountIdentifier'
          and a.destination_data - 'accountIdentifier' = '{}'::jsonb
          and length(btrim(coalesce(a.destination_data->>'accountIdentifier',''))) >= 4
        when a.destination_type_snapshot='manual_payout' then
          public.valid_manual_payout_destination(a.destination_schema_snapshot,a.destination_data)
        else false end as destination_snapshot_valid
    from withdrawal_payout_allocations a
    left join admin_actions_api.withdrawal_allocation_payout_safe evidence
      on evidence.allocation_id = a.id
    left join lateral (
      select f.failure_category, f.reason, f.actor_email_safe, f.request_id, f.failed_at
      from admin_actions_api.withdrawal_allocation_failure_safe f
      where f.allocation_id = a.id
      order by f.failed_at desc, f.id desc limit 1
    ) failure on true
    left join lateral (
      select count(*)::int as retry_count
      from admin_actions_api.withdrawal_action_audit_safe h
      where h.withdrawal_reference = a.withdrawal_request_id::text
        and h.allocation_reference = a.id::text
        and h.action_type = 'withdrawal.allocation.retry_failed'
        and h.outcome = 'completed'
    ) retry on true
    left join admin_actions_api.withdrawal_allocation_supersession_safe supersedes
      on supersedes.original_allocation_id = a.id
    left join admin_actions_api.withdrawal_allocation_supersession_safe superseded
      on superseded.replacement_allocation_id = a.id
    where a.withdrawal_request_id=${id} order by a.id
  `)
  const safeAllocations: SafeWithdrawalAllocation[] = allocations.rows.map((item) => ({
    id: count(item.id),
    withdrawalRequestId: count(item.withdrawal_request_id),
    methodCode: String(item.method_code_snapshot),
    methodDisplayName: String(item.method_display_name_snapshot),
    payoutCurrency: String(item.payout_currency_snapshot),
    destinationType: String(item.destination_type_snapshot),
    destinationLabel: String(item.destination_label),
    destination: String(item.masked_destination),
    destinationContextLabel: item.destination_context_label === null
      ? null
      : String(item.destination_context_label),
    destinationContext: item.destination_context === null
      ? null
      : String(item.destination_context),
    amountUsd: decimal(item.amount_usd),
    state: String(item.state),
    createdAt: requiredIso(item.created_at),
    updatedAt: requiredIso(item.updated_at),
    processingAt: iso(item.processing_at),
    paidAt: iso(item.paid_at),
    failedAt: iso(item.failed_at),
    cancelledAt: iso(item.cancelled_at),
    payoutEvidence: item.actual_payout_amount == null ? null : {
      actualPayoutAmount: decimal(item.actual_payout_amount),
      actualPayoutCurrency: String(item.actual_payout_currency),
      evidenceType: String(item.evidence_type),
      maskedExternalReference: item.masked_external_reference === null
        ? null
        : String(item.masked_external_reference),
      exchangeRate: item.exchange_rate === null ? null : compactDecimal(item.exchange_rate),
      exchangeRateSource: item.exchange_rate_source === null
        ? null
        : String(item.exchange_rate_source),
      exchangeRateQuotedAt: iso(item.exchange_rate_quoted_at),
      actorType: String(item.actor_type),
      actorEmail: item.actor_email_safe === null ? null : String(item.actor_email_safe),
      paidAt: requiredIso(item.evidence_paid_at),
    },
    failureRecord: item.failure_category == null ? null : {
      category: String(item.failure_category),
      reason: String(item.failure_reason),
      actorEmail: item.failure_actor_email_safe === null
        ? null
        : String(item.failure_actor_email_safe),
      requestId: String(item.failure_request_id),
      failedAt: requiredIso(item.failure_recorded_at),
    },
    retryCount: count(item.retry_count ?? 0),
    retryEligible: false,
    retryEligibilityReason: 'allocation_not_failed',
    supersedesAllocationId: item.superseded_by_allocation_id == null ? null : count(item.superseded_by_allocation_id),
    supersededByAllocationId: item.supersedes_allocation_id == null ? null : count(item.supersedes_allocation_id),
    effectiveForPayout: item.superseded_by_allocation_id == null,
    amountValid: bool(item.amount_valid),
    methodSnapshotValid: bool(item.method_snapshot_valid),
    destinationSnapshotValid: bool(item.destination_snapshot_valid),
  }))
  const allocationConsistency = describeWithdrawalAllocationConsistency({
    withdrawalId: count(row.id),
    allocationModel: String(row.allocation_model),
    withdrawalStatus: String(row.status),
    requestedAmountUsd: decimal(row.requested_amount_usd),
    mappedSnapshotTotalUsd: decimal(row.mapped_snapshot_total),
    mappedCurrentTotalUsd: decimal(row.mapped_current_total),
    reservedCashbackUsd: decimal(row.reserved_cashback_total),
    mappedItemCount: count(row.item_count),
    reservedItemCount: count(row.reserved_count),
    parentPayoutExists: bool(row.payout_exists),
    allocations: safeAllocations,
  })
  const splitModel = String(row.allocation_model) === 'split'
  const allocationsPending = safeAllocations.length > 0
    && safeAllocations.every((allocation) => allocation.state === 'pending')
  const splitMethodSupported = safeAllocations.length >= 1
    && safeAllocations.length <= 5
    && safeAllocations.every((allocation) => allocation.methodSnapshotValid)
  const splitDestinationsComplete = safeAllocations.length > 0
    && safeAllocations.every((allocation) => allocation.destinationSnapshotValid)
  const eligibility = describeWithdrawalProcessingEligibility({
    status: String(row.status), itemCount: count(row.item_count),
    ownerMismatchCount: count(row.owner_mismatch_count), reservedItemCount: count(row.reserved_count),
    otherActiveMappingCount: count(row.other_active_mapping_count),
    mappedSnapshotTotalMatches: bool(row.mapped_total_matches), itemAmountsValid: bool(row.amounts_valid),
    payoutExists: bool(row.payout_exists),
    supportedMethod: splitModel ? splitMethodSupported : bool(row.legacy_supported_method),
    destinationComplete: splitModel ? splitDestinationsComplete : bool(row.legacy_destination_complete),
    allocationStateReady: splitModel ? allocationsPending : true,
  })
  const rejectionEligibility = describeWithdrawalRejectionEligibility({
    status: String(row.status), itemCount: count(row.item_count),
    ownerMismatchCount: count(row.owner_mismatch_count), reservedItemCount: count(row.reserved_count),
    otherActiveMappingCount: count(row.other_active_mapping_count),
    mappedSnapshotTotalMatches: bool(row.mapped_total_matches), itemAmountsValid: bool(row.amounts_valid),
    payoutExists: bool(row.payout_exists),
  })
  const splitActionSafe = !splitModel || (allocationConsistency.valid && allocationsPending)
  const audit = await db.execute<Record<string, unknown>>(sql`
    select occurred_at, actor_email, actor_role, action_type, request_id,
      reason, outcome, before_state, after_state, error_category, allocation_reference
    from admin_actions_api.withdrawal_action_audit_safe
    where withdrawal_reference = ${String(id)}
    order by occurred_at desc, request_id desc limit 100
  `)
  return {
    id: count(row.id), amountUsd: decimal(row.requested_amount_usd), method: String(row.payout_method), status: String(row.status),
    requestedAt: iso(row.requested_at), updatedAt: iso(row.updated_at), customer: maskIdentifier(String(row.telegram_user_id)),
    allocationModel: String(row.allocation_model),
    destination: row.allocation_model === 'split' ? `${allocations.rows.length} masked destinations` : maskIdentifier(row.payout_method === 'usdt_wallet' ? String(row.wallet_address ?? '') : String(row.phone_number ?? '')),
    network: row.wallet_network === null ? null : String(row.wallet_network), operator: row.mobile_operator === null ? null : String(row.mobile_operator),
    itemCount: count(row.item_count), currency: 'USD' as const, processingAt: iso(row.processing_at),
    rejectedAt: iso(row.rejected_at),
    mappedSnapshotTotalUsd: decimal(row.mapped_snapshot_total),
    mappedCurrentTotalUsd: decimal(row.mapped_current_total),
    reservedCashbackUsd: decimal(row.reserved_cashback_total),
    payoutExists: bool(row.payout_exists),
    startProcessingEligible: eligibility.eligible && splitActionSafe,
    processingEligibilityReason: eligibility.eligible && splitActionSafe
      ? eligibility.reasonCode
      : splitModel && !splitActionSafe ? 'inconsistent' : eligibility.reasonCode,
    rejectionEligible: rejectionEligibility.eligible && splitActionSafe,
    rejectionEligibilityReason: rejectionEligibility.eligible && splitActionSafe
      ? rejectionEligibility.reasonCode
      : splitModel && !splitActionSafe ? 'inconsistent' : rejectionEligibility.reasonCode,
    cashbackReleased: String(row.status) === 'rejected'
      && count(row.item_count) > 0
      && count(row.available_count) === count(row.item_count)
      && bool(row.mapped_total_matches)
      && bool(row.amounts_valid)
      && !bool(row.payout_exists),
    consistencyWarnings: ['requested', 'processing'].includes(String(row.status))
      ? Array.from(new Set([
        ...allocationConsistency.warnings,
        ...eligibility.warnings.filter((warning) =>
          String(row.status) === 'requested' || warning !== 'Not every payout allocation is pending.'),
        ...rejectionEligibility.warnings,
      ]))
      : allocationConsistency.warnings,
    mappedItems: mappedItems.rows.map((item, index) => ({
      number: index + 1, state: String(item.state), snapshotAmountUsd: decimal(item.snapshot_amount),
      currentAmount: item.current_amount === null ? null : decimal(item.current_amount),
      currency: item.source_currency === null ? null : String(item.source_currency),
    })),
    allocations: safeAllocations.map((allocation) => {
      const consistency = allocationConsistency.allocationConsistency[allocation.id]
        ?? { valid: false, warnings: ['Allocation consistency could not be determined.'] }
      const supportedDestination = ['usdt_wallet', 'mobile_topup', 'manual_payout'].includes(allocation.destinationType)
      const revealEligible = String(row.status) === 'processing'
        && allocation.state === 'processing'
        && allocationConsistency.valid
        && consistency.valid
        && supportedDestination
        && allocation.payoutEvidence === null
      const markPaidUsdtEligible = String(row.status) === 'processing'
        && allocation.state === 'processing'
        && allocationConsistency.valid
        && consistency.valid
        && allocation.methodCode === 'usdt_wallet'
        && allocation.destinationType === 'usdt_wallet'
        && allocation.payoutCurrency === 'USDT'
        && allocation.payoutEvidence === null
      const markPaidMobileEligible = String(row.status) === 'processing'
        && allocation.state === 'processing'
        && allocationConsistency.valid
        && consistency.valid
        && allocation.methodCode === 'mobile_topup'
        && allocation.destinationType === 'mobile_topup'
        && allocation.payoutCurrency === 'DZD'
        && allocation.payoutEvidence === null
      const markPaidManualEligible = String(row.status) === 'processing'
        && allocation.state === 'processing'
        && allocationConsistency.valid
        && consistency.valid
        && allocation.destinationType === 'manual_payout'
        && ['USD', 'DZD'].includes(allocation.payoutCurrency)
        && allocation.payoutEvidence === null
      const reconciliation = describeAllocationReconciliation({
        withdrawalStatus: String(row.status),
        allocation,
        parentConsistencyValid: allocationConsistency.valid,
        allocationConsistencyValid: consistency.valid,
      })
      const markFailedEligible = reconciliation.failurePotentiallyEligible
      return {
        ...allocation,
        consistency,
        reconciliation,
        revealEligible,
        revealEligibilityReason: revealEligible
          ? 'eligible'
          : String(row.status) !== 'processing'
            ? 'parent_not_processing'
            : allocation.state !== 'processing'
              ? 'allocation_not_processing'
              : !supportedDestination
                ? 'unsupported_destination'
                : allocation.payoutEvidence !== null
                  ? 'payout_already_recorded'
                  : 'inconsistent',
        markPaidUsdtEligible,
        markPaidUsdtEligibilityReason: markPaidUsdtEligible
          ? 'eligible'
          : String(row.status) !== 'processing'
            ? 'parent_not_processing'
            : allocation.state !== 'processing'
              ? 'allocation_not_processing'
              : allocation.methodCode !== 'usdt_wallet'
                || allocation.destinationType !== 'usdt_wallet'
                || allocation.payoutCurrency !== 'USDT'
                ? 'wrong_method'
                : allocation.payoutEvidence !== null
                  ? 'payout_already_recorded'
                  : 'inconsistent',
        markPaidMobileEligible,
        markPaidMobileEligibilityReason: markPaidMobileEligible
          ? 'eligible'
          : String(row.status) !== 'processing'
            ? 'parent_not_processing'
            : allocation.state !== 'processing'
              ? 'allocation_not_processing'
              : allocation.methodCode !== 'mobile_topup'
                || allocation.destinationType !== 'mobile_topup'
                || allocation.payoutCurrency !== 'DZD'
                ? 'wrong_method'
                : allocation.payoutEvidence !== null
                  ? 'payout_already_recorded'
                  : 'inconsistent',
        markPaidManualEligible,
        markFailedEligible,
        markFailedEligibilityReason: markFailedEligible
          ? 'eligible'
          : reconciliation.failureEligibilityReason,
        retryEligible: String(row.status) === 'processing'
          && allocation.state === 'failed'
          && allocation.failureRecord !== null
          && allocation.payoutEvidence === null
          && allocationConsistency.valid
          && consistency.valid
          && !bool(row.payout_exists),
        retryEligibilityReason: String(row.status) !== 'processing'
          ? 'parent_not_processing'
          : allocation.state !== 'failed'
            ? 'allocation_not_failed'
            : allocation.payoutEvidence !== null
              ? 'payout_already_recorded'
              : allocation.failureRecord === null
                ? 'missing_failure_history'
                : (!allocationConsistency.valid || !consistency.valid)
                  ? 'inconsistent'
                  : bool(row.payout_exists)
                    ? 'legacy_payout_conflict'
                    : 'eligible',
      }
    }),
    allocationSummary: {
      model: allocationConsistency.model,
      valid: allocationConsistency.valid,
      actionSafe: allocationConsistency.actionSafe,
      allocationCount: allocationConsistency.allocationCount,
      allocatedTotalUsd: allocationConsistency.allocatedTotalUsd,
      remainingUnallocatedUsd: allocationConsistency.remainingUnallocatedUsd,
      overallocatedUsd: allocationConsistency.overallocatedUsd,
      reservedCashbackUsd: allocationConsistency.reservedCashbackUsd,
      stateSummary: allocationConsistency.stateSummary,
      reconciliationState: allocationConsistency.reconciliationState,
      reconciliationSummary: allocationConsistency.reconciliationSummary,
      parentFinalizationEligible: allocationConsistency.parentFinalizationEligible,
      parentFinalizationReason: allocationConsistency.parentFinalizationReason,
      warnings: allocationConsistency.warnings,
    },
    actionHistory: audit.rows.map(entry => ({
      occurredAt: iso(entry.occurred_at), actor: entry.actor_email === null ? 'Authenticated admin' : String(entry.actor_email),
      actorRole: String(entry.actor_role), actionType: String(entry.action_type), requestId: String(entry.request_id),
      allocationId: entry.allocation_reference == null ? null : count(entry.allocation_reference),
      reason: entry.reason === null ? '' : String(entry.reason), outcome: String(entry.outcome),
      beforeState: entry.before_state === null ? null : String(entry.before_state),
      afterState: entry.after_state === null ? null : String(entry.after_state),
      errorCategory: entry.error_category === null ? null : String(entry.error_category),
    })),
  }
}

export async function listFunding(input: FundingListInput, env: AdminReadEnv) {
  const db = createDatabase(env)
  const staleDays = FUNDING_DRAFT_STALE_DAYS
  const blocked = sql`(
    (select count(*) from public.funding_batch_items f where f.funding_batch_id=b.id) <> b.item_count
    or exists(select 1 from public.funding_batch_items f
      left join public.cashback_items ci on ci.id=f.cashback_item_id
      where f.funding_batch_id=b.id and (f.reservation_state<>'active' or ci.id is null
        or ci.state<>'settled_waiting_withdrawal' or ci.source_currency is distinct from b.currency
        or f.currency is distinct from b.currency or ci.cashback_amount is distinct from f.cashback_amount
        or ci.source_commission is distinct from f.source_commission_snapshot
        or ci.commission_basis_field is distinct from f.commission_basis_snapshot
        or ci.settled_at is distinct from f.settled_at_snapshot
        or exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x
          where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged'))
        or exists(select 1 from public.funding_batch_items other where other.cashback_item_id=f.cashback_item_id
          and other.id<>f.id and other.reservation_state in ('active','funded'))))
  )`
  const filters = sql`(${input.status === undefined} or b.status=${input.status ?? null})
    and (${input.currency === undefined} or b.currency=${input.currency ?? null})
    and (${input.createdFrom === undefined} or b.created_at >= ${input.createdFrom ?? null}::date)
    and (${input.createdTo === undefined} or b.created_at < (${input.createdTo ?? null}::date + interval '1 day'))
    and (${input.confirmedFrom === undefined} or (b.confirmed_at is not null and b.confirmed_at >= ${input.confirmedFrom ?? null}::date))
    and (${input.confirmedTo === undefined} or (b.confirmed_at is not null and b.confirmed_at < (${input.confirmedTo ?? null}::date + interval '1 day')))
    and (${input.stale === undefined} or (b.status='draft' and (b.created_at < now() - make_interval(days => ${staleDays}))=${input.stale ?? null}))
    and (${input.readiness === undefined} or
      (${input.readiness === 'stale'} and b.status='draft' and b.created_at < now() - make_interval(days => ${staleDays})) or
      (${input.readiness === 'blocked'} and b.status='draft' and ${blocked}) or
      (${input.readiness === 'ready'} and b.status='draft' and b.created_at >= now() - make_interval(days => ${staleDays}) and not ${blocked}))`
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from public.funding_batches b where ${filters}`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select b.id, b.status, b.currency, coalesce(b.funded_cashback_total, sum(f.cashback_amount))::text as batch_total,
      coalesce(b.item_count, count(f.id))::int as item_count, b.created_at, b.confirmed_at, b.received_at,
      b.cancelled_at, (b.status='draft' and b.created_at < now()-make_interval(days => ${staleDays})) as stale,
      (b.status='draft' and ${blocked}) as blocked,
      exists(select 1 from funding_batch_items f2 join order_reconciliation_api.order_financial_reconciliation_conflicts_safe x on x.cashback_item_id=f2.cashback_item_id where f2.funding_batch_id=b.id and x.review_status in ('open','acknowledged')) as has_open_conflict
    from public.funding_batches b left join public.funding_batch_items f on f.funding_batch_id=b.id
    where ${filters}
    group by b.id order by b.created_at desc, b.id desc limit ${input.limit} offset ${offset(input)}
  `)
  const metricsResult = await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from public.funding_batches where status='draft') as draft_count,
      (select count(*)::int from public.funding_batches where status='draft' and created_at < now()-make_interval(days => ${staleDays})) as stale_draft_count,
      (select count(*)::int from public.funding_batches b where b.status='draft' and ${blocked}) as blocked_draft_count,
      (select count(*)::int from public.funding_batches where status='confirmed' and confirmed_at >= now()-interval '30 days') as confirmed_last_30_days
  `)
  const eligibleResult = await db.execute<Record<string, unknown>>(sql`
    select ci.source_currency as currency,count(*)::int as item_count,coalesce(sum(ci.cashback_amount),0)::text as exact_total
    from public.cashback_items ci
    where ci.state='settled_waiting_withdrawal' and ci.source_currency is not null
      and ci.cashback_amount is not null and ci.cashback_amount>0 and ci.cashback_amount<'Infinity'::numeric
      and ci.settled_at is not null and ci.source_commission is not null and ci.source_commission>=0
      and ci.source_commission<'Infinity'::numeric
      and ci.cashback_amount=ci.source_commission*ci.customer_share_bps/10000
      and not exists(select 1 from public.funding_batch_items f where f.cashback_item_id=ci.id and f.reservation_state in ('active','funded'))
      and not exists(select 1 from public.withdrawal_request_items w where w.cashback_item_id=ci.id)
      and not exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x
        where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged'))
    group by ci.source_currency order by ci.source_currency
  `)
  const metrics=metricsResult.rows[0]??{}
  return { items: result.rows.map((row) => ({
    id: count(row.id), status: String(row.status), currency: String(row.currency),
    fundedCashbackTotal: row.batch_total === null ? null : decimal(row.batch_total),
    itemCount: count(row.item_count), createdAt: iso(row.created_at), confirmedAt: iso(row.confirmed_at), receivedAt: iso(row.received_at), cancelledAt: iso(row.cancelled_at), hasOpenConflict: bool(row.has_open_conflict),
    stale:bool(row.stale),blocked:bool(row.blocked),readiness:row.status!=='draft'?'terminal':row.blocked===true?'blocked':row.stale===true?'stale':'ready',
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0),
    metrics:{draftCount:count(metrics.draft_count??0),staleDraftCount:count(metrics.stale_draft_count??0),blockedDraftCount:count(metrics.blocked_draft_count??0),confirmedLast30Days:count(metrics.confirmed_last_30_days??0),staleThresholdDays:staleDays,
      eligibleByCurrency:eligibleResult.rows.map(row=>({currency:String(row.currency),itemCount:count(row.item_count),exactTotal:decimal(row.exact_total)}))} }
}

export async function getFundingDetail(id: number, env: AdminReadEnv) {
  const db = createDatabase(env)
  const batchResult = await db.execute<Record<string, unknown>>(sql`
    select id, status, source, currency, gross_withdrawal_amount::text,
      withdrawal_fee::text, net_received_amount::text, received_at,
      eligibility_cutoff_at, funded_cashback_total::text, item_count,
      coalesce(funded_cashback_total,(select sum(f.cashback_amount) from public.funding_batch_items f where f.funding_batch_id=funding_batches.id),0)::text as batch_total,
      created_at, confirmed_at, updated_at, cancelled_at, cancellation_reason, external_reference,
      (status='draft' and created_at<now()-make_interval(days => ${FUNDING_DRAFT_STALE_DAYS})) as stale,
      greatest(0,floor(extract(epoch from (now()-created_at))/86400))::int as draft_age_days
    from funding_batches where id = ${id} limit 1
  `)
  const batch = batchResult.rows[0]
  if (!batch) return null
  const itemResult = await db.execute<Record<string, unknown>>(sql`
    select fbi.cashback_amount::text, fbi.currency, fbi.created_at,
      fbi.source_commission_snapshot::text, fbi.commission_basis_snapshot, fbi.settled_at_snapshot,fbi.reservation_state,
      ci.id as cashback_item_id, ci.sub_order_id, ci.state, ci.source_currency, ci.cashback_amount::text as current_amount,
      c.id as claim_id, c.order_id, u.telegram_user_id,
      exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged')) as has_open_conflict,
      (fbi.reservation_state='active' and ci.state='settled_waiting_withdrawal' and ci.cashback_amount=fbi.cashback_amount and ci.source_currency=fbi.currency and ci.settled_at=fbi.settled_at_snapshot and ci.source_commission is not distinct from fbi.source_commission_snapshot and ci.commission_basis_field is not distinct from fbi.commission_basis_snapshot and not exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged'))) as ready
    from funding_batch_items fbi
    inner join cashback_items ci on ci.id = fbi.cashback_item_id
    inner join cashback_claims c on c.id = ci.claim_id
    inner join users u on u.id = c.user_id
    where fbi.funding_batch_id = ${id}
    order by fbi.id
  `)
  const draftStale=bool(batch.stale)
  const readinessBlockers=String(batch.status)!=='draft'?[]:[
    ...(itemResult.rows.length!==count(batch.item_count)?['Frozen item count no longer matches the draft snapshot.']:[]),
    ...itemResult.rows.flatMap((row) => row.has_open_conflict === true ? [`Cashback item #${String(row.cashback_item_id)} has an unresolved financial reconciliation conflict.`] : row.ready === true ? [] : [`Cashback item #${String(row.cashback_item_id)} changed or is not eligible for funding.`]),
  ]
  return {
    id: count(batch.id),
    status: String(batch.status),
    source: String(batch.source),
    currency: String(batch.currency),
    grossWithdrawalAmount: batch.gross_withdrawal_amount === null ? null : decimal(batch.gross_withdrawal_amount),
    withdrawalFee: batch.withdrawal_fee === null ? null : decimal(batch.withdrawal_fee),
    netReceivedAmount: batch.net_received_amount === null ? null : decimal(batch.net_received_amount),
    fundedCashbackTotal: decimal(batch.batch_total),
    itemCount: count(batch.item_count),
    receivedAt: iso(batch.received_at),
    eligibilityCutoffAt: iso(batch.eligibility_cutoff_at),
    createdAt: iso(batch.created_at),
    confirmedAt: iso(batch.confirmed_at),
    updatedAt: iso(batch.updated_at),
    cancelledAt: iso(batch.cancelled_at), cancellationReason: batch.cancellation_reason === null ? null : String(batch.cancellation_reason),
    externalReference: batch.external_reference === null ? null : String(batch.external_reference),
    draftAgeDays:count(batch.draft_age_days), stale:draftStale, staleThresholdDays:FUNDING_DRAFT_STALE_DAYS,
    readinessState:String(batch.status)!=='draft'?'terminal':readinessBlockers.length>0?'blocked':draftStale?'stale_review_required':'ready',
    readinessBlockers,
    readinessEligible: String(batch.status)==='draft' && itemResult.rows.length>0 && itemResult.rows.every((row)=>row.ready===true),
    audit: (await db.execute<Record<string, unknown>>(sql`select occurred_at,actor_email,actor_role,action_type,request_id,reason,outcome,before_state,after_state from admin_actions_api.funding_action_audit_safe where target_reference=${String(id)} order by occurred_at desc limit 50`)).rows.map((row)=>({occurredAt:iso(row.occurred_at),actor:row.actor_email===null?'Authenticated admin':String(row.actor_email),actorRole:String(row.actor_role),action:String(row.action_type),requestId:String(row.request_id),reason:String(row.reason??''),outcome:String(row.outcome),beforeState:row.before_state===null?null:String(row.before_state),afterState:row.after_state===null?null:String(row.after_state)})),
    items: itemResult.rows.map((row, index) => ({
      number: index + 1,
      cashbackItemId: count(row.cashback_item_id), claimId:count(row.claim_id), subOrderId:String(row.sub_order_id),
      orderId: String(row.order_id),
      customer: maskIdentifier(String(row.telegram_user_id)),
      state: String(row.state),
      amount: decimal(row.cashback_amount),
      currency: String(row.currency),
      includedAt: iso(row.created_at),
      sourceCommission:row.source_commission_snapshot===null?null:decimal(row.source_commission_snapshot),
      commissionBasis:row.commission_basis_snapshot===null?null:String(row.commission_basis_snapshot),
      settledAt:iso(row.settled_at_snapshot), currentAmount:row.current_amount===null?null:decimal(row.current_amount), sourceCurrency:row.source_currency===null?null:String(row.source_currency),
      hasOpenConflict:bool(row.has_open_conflict), ready:bool(row.ready), reservationState:String(row.reservation_state),
    })),
  }
}

export async function listFundingCandidates(currency: string, env: AdminReadEnv) {
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    select ci.id,ci.sub_order_id,ci.cashback_amount::text,ci.source_currency,ci.source_commission::text,
      ci.commission_basis_field,ci.settled_at,c.order_id,u.telegram_user_id,
      exists(select 1 from public.funding_batch_items f where f.cashback_item_id=ci.id and f.reservation_state in ('active','funded')) as already_selected,
      exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged')) as has_open_conflict
    from public.cashback_items ci join public.cashback_claims c on c.id=ci.claim_id join public.users u on u.id=c.user_id
    where ci.state='settled_waiting_withdrawal' and ci.source_currency=${currency}
    order by ci.settled_at,ci.id limit 500
  `)
  return result.rows.map((row)=>({id:count(row.id),subOrderId:String(row.sub_order_id),orderId:String(row.order_id),customer:maskIdentifier(String(row.telegram_user_id)),amount:decimal(row.cashback_amount),currency:String(row.source_currency),sourceCommission:row.source_commission===null?null:decimal(row.source_commission),commissionBasis:row.commission_basis_field===null?null:String(row.commission_basis_field),settledAt:iso(row.settled_at),alreadySelected:bool(row.already_selected),hasOpenConflict:bool(row.has_open_conflict)}))
}

export async function listUsers(input: PageInput, env: AdminReadEnv, includeEmail = false): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const search = input.search?.trim() ?? ''
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from users u left join admin_actions_api.customer_email_safe e on e.user_id=u.id where ${search === ''} or u.id::text=${search} or position(lower(${search}) in lower(u.telegram_user_id)) > 0 or position(lower(${search}) in lower(u.telegram_username)) > 0 or (${includeEmail} and position(lower(${search}) in lower(e.verified_email)) > 0) or exists(select 1 from cashback_claims c left join affiliate_orders ao on ao.order_id=c.order_id where c.user_id=u.id and (c.order_id=${search} or ao.sub_order_id=${search}))`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select u.id, u.telegram_user_id, u.telegram_username, u.created_at, u.account_closed_at,
      case when ${includeEmail} then e.verified_email else null end as verified_email,
      orders.order_count, withdrawals.withdrawal_count,
      balances.pending_usd, balances.waiting_usd, balances.available_usd
    from users u left join admin_actions_api.customer_email_safe e on e.user_id=u.id
    cross join lateral (select count(*)::int as order_count from cashback_claims where user_id = u.id) orders
    cross join lateral (select count(*)::int as withdrawal_count from withdrawal_requests where user_id = u.id) withdrawals
    cross join lateral (
      select
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'pending' and ci.source_currency = 'USD'), 0)::text as pending_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'settled_waiting_withdrawal' and ci.source_currency = 'USD'), 0)::text as waiting_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'available' and ci.source_currency = 'USD'), 0)::text as available_usd
      from cashback_claims c left join cashback_items ci on ci.claim_id = c.id where c.user_id = u.id
    ) balances
    where ${search === ''} or u.id::text=${search} or position(lower(${search}) in lower(u.telegram_user_id)) > 0 or position(lower(${search}) in lower(u.telegram_username)) > 0 or (${includeEmail} and position(lower(${search}) in lower(e.verified_email)) > 0) or exists(select 1 from cashback_claims c left join affiliate_orders ao on ao.order_id=c.order_id where c.user_id=u.id and (c.order_id=${search} or ao.sub_order_id=${search}))
    order by u.created_at desc, u.id desc limit ${input.limit} offset ${offset(input)}
  `)
  return { items: result.rows.map((row) => ({
    id: count(row.id), customer: row.telegram_user_id ? maskIdentifier(String(row.telegram_user_id)) : `#${row.id}`,
    username: row.telegram_username ? maskIdentifier(String(row.telegram_username)) : null,
    email: row.verified_email === null ? null : String(row.verified_email),
    status: row.account_closed_at === null ? 'active' : 'closed', telegramLinked: row.telegram_user_id !== null,
    joinedAt: iso(row.created_at),
    orderCount: count(row.order_count), withdrawalCount: count(row.withdrawal_count),
    pendingUsd: decimal(row.pending_usd), waitingFundingUsd: decimal(row.waiting_usd), availableUsd: decimal(row.available_usd),
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}

export async function getTelegramCustomerMetrics(env: AdminReadEnv): Promise<{ linkedCustomers: number; activeLinkedCustomers: number; closedLinkedCustomers: number }> {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select count(*) filter(where telegram_user_id is not null)::int as linked,
      count(*) filter(where telegram_user_id is not null and account_closed_at is null)::int as active,
      count(*) filter(where telegram_user_id is not null and account_closed_at is not null)::int as closed
    from public.users
  `)
  const row = result.rows[0]
  return { linkedCustomers: count(row?.linked), activeLinkedCustomers: count(row?.active), closedLinkedCustomers: count(row?.closed) }
}

export async function getUserDetail(id: number, env: AdminReadEnv, includeEmail = false) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select u.id,u.telegram_user_id,u.telegram_username,u.created_at,u.account_closed_at,
      case when ${includeEmail} then e.verified_email else null end as verified_email,
      (select count(*)::int from cashback_claims c where c.user_id=u.id) as claim_count,
      (select count(*)::int from affiliate_orders ao join cashback_claims c on c.order_id=ao.order_id where c.user_id=u.id) as provider_order_count,
      (select count(*)::int from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=u.id) as cashback_count,
      (select count(*)::int from withdrawal_requests w where w.user_id=u.id) as withdrawal_count,
      (select count(*)::int from customer_notification_outbox n where n.user_id=u.id) as notification_count,
      (select count(*)::int from customer_notification_outbox n where n.user_id=u.id and n.status='pending') as notification_pending_count,
      (select count(*)::int from customer_notification_outbox n where n.user_id=u.id and n.status='sending') as notification_sending_count,
      (select count(*)::int from customer_notification_outbox n where n.user_id=u.id and n.status='sent') as notification_sent_count,
      (select count(*)::int from customer_notification_outbox n where n.user_id=u.id and n.status='failed') as notification_failed_count,
      (select count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.customer_id=u.id and x.review_status in ('open','acknowledged')) as active_conflict_count
    from users u left join admin_actions_api.customer_email_safe e on e.user_id=u.id where u.id=${id} limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  const balanceRows=await db.execute<Record<string,unknown>>(sql`
    select ci.source_currency as currency,ci.state,count(*)::int as item_count,
      coalesce(sum(ci.cashback_amount),0)::text as exact_amount
    from cashback_items ci join cashback_claims c on c.id=ci.claim_id
    where c.user_id=${id} group by ci.source_currency,ci.state order by ci.source_currency,ci.state
  `)
  const warnings=await db.execute<Record<string,unknown>>(sql`
    select warning,count(*)::int as item_count from (
      select 'Available cashback missing confirmed funding' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id
        where c.user_id=${id} and ci.state='available' and not exists(select 1 from funding_batch_items fbi join funding_batches fb on fb.id=fbi.funding_batch_id where fbi.cashback_item_id=ci.id and fbi.reservation_state='funded' and fb.status='confirmed')
      union all
      select 'Reserved cashback missing active withdrawal' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id
        where c.user_id=${id} and ci.state='reserved_for_withdrawal' and not exists(select 1 from withdrawal_request_items wri join withdrawal_requests wr on wr.id=wri.withdrawal_request_id where wri.cashback_item_id=ci.id and wr.status in ('requested','processing'))
      union all
      select 'Withdrawal mapping belongs to a different customer' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id join withdrawal_request_items wri on wri.cashback_item_id=ci.id join withdrawal_requests wr on wr.id=wri.withdrawal_request_id
        where c.user_id=${id} and wr.user_id is distinct from c.user_id
      union all
      select 'Paid cashback missing completed withdrawal history' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id
        where c.user_id=${id} and ci.state='paid' and not exists(select 1 from withdrawal_request_items wri join withdrawal_requests wr on wr.id=wri.withdrawal_request_id where wri.cashback_item_id=ci.id and wr.status='paid')
      union all
      select 'Funding snapshot does not match current settled cashback' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id join funding_batch_items fbi on fbi.cashback_item_id=ci.id join funding_batches fb on fb.id=fbi.funding_batch_id
        where c.user_id=${id} and fb.status='confirmed' and (fbi.cashback_amount is distinct from ci.cashback_amount or fbi.currency is distinct from ci.source_currency or ci.state not in ('available','reserved_for_withdrawal','paid'))
      union all
      select 'Cashback ownership or parent-order relationship mismatch' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id left join affiliate_orders ao on ao.sub_order_id=ci.sub_order_id
        where c.user_id=${id} and (ao.sub_order_id is null or ao.order_id is distinct from c.order_id)
      union all
      select 'Committed cashback has active provider divergence' as warning,ci.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id
        join order_reconciliation_api.order_financial_reconciliation_conflicts_safe x on x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged')
        where c.user_id=${id} and ci.state in ('available','reserved_for_withdrawal','paid')
    ) w group by warning order by warning
  `)
  return {
    id: count(row.id), customer: row.telegram_user_id ? maskIdentifier(String(row.telegram_user_id)) : `#${row.id}`,
    username: row.telegram_username ? maskIdentifier(String(row.telegram_username)) : null,
    email: row.verified_email === null ? null : String(row.verified_email),
    status: row.account_closed_at === null ? 'active' : 'closed', telegramLinked: row.telegram_user_id !== null,
    joinedAt: iso(row.created_at),
    orderCount:count(row.claim_count),providerOrderCount:count(row.provider_order_count),cashbackCount:count(row.cashback_count),withdrawalCount:count(row.withdrawal_count),
    notificationCount:count(row.notification_count),notificationPendingCount:count(row.notification_pending_count),notificationSendingCount:count(row.notification_sending_count),notificationSentCount:count(row.notification_sent_count),failedNotificationCount:count(row.notification_failed_count),activeConflictCount:count(row.active_conflict_count),
    balances:balanceRows.rows.map((entry)=>({currency:entry.currency===null?'Unknown':String(entry.currency),state:String(entry.state),itemCount:count(entry.item_count),amount:decimal(entry.exact_amount)})),
    warnings:warnings.rows.map((entry)=>({message:String(entry.warning),itemCount:count(entry.item_count)})),
  }
}

export const CUSTOMER_SUPPORT_SECTIONS=['orders','cashback','funding','withdrawals','notifications','reconciliation','timeline'] as const
export type CustomerSupportSection=typeof CUSTOMER_SUPPORT_SECTIONS[number]

export async function listCustomerSupportSection(userId:number,section:CustomerSupportSection,input:PageInput,env:AdminReadEnv):Promise<PageResult<Record<string,unknown>>|null>{
  const db=createDatabase(env);const skip=offset(input)
  let totalSql
  let rowsSql
  if(section==='orders'){
    totalSql=sql`select count(*)::int as total from cashback_claims where user_id=${userId}`
    rowsSql=sql`select c.id as claim_id,c.order_id,c.status as claim_status,c.claimed_at,c.verified_at,c.updated_at,
      (select count(*)::int from affiliate_orders ao where ao.order_id=c.order_id) as provider_order_count,
      (select string_agg(distinct ao.order_status,', ' order by ao.order_status) from affiliate_orders ao where ao.order_id=c.order_id) as provider_statuses,
      (select string_agg(ao.sub_order_id,', ' order by ao.sub_order_id) from affiliate_orders ao where ao.order_id=c.order_id) as sub_order_ids,
      (select max(ao.last_synced_at) from affiliate_orders ao where ao.order_id=c.order_id) as last_synced_at,
      (select count(*)::int from cashback_items ci where ci.claim_id=c.id) as cashback_count,
      (select coalesce(sum(ci.cashback_amount),0)::text from cashback_items ci where ci.claim_id=c.id and ci.source_currency='USD') as cashback_usd
      from cashback_claims c where c.user_id=${userId} order by c.claimed_at desc,c.id desc limit ${input.limit} offset ${skip}`
  }else if(section==='cashback'){
    totalSql=sql`select count(*)::int as total from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId}`
    rowsSql=sql`select ci.id,ci.state,ci.cashback_amount::text as amount,ci.source_currency as currency,ci.sub_order_id,c.order_id,c.id as claim_id,
      ci.created_at,ci.updated_at,ci.settled_at,ci.funded_at,ci.paid_at,ci.cancelled_at,ci.reversed_at,
      fb.funding_batch_id,fb.status as funding_status,wr.id as withdrawal_id,wr.status as withdrawal_status,
      case when ci.state in ('available','reserved_for_withdrawal','paid') then 'financially committed' when ci.state='settled_waiting_withdrawal' then 'settlement snapshot' else 'provisional' end as lock_level,
      exists(select 1 from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.cashback_item_id=ci.id and x.review_status in ('open','acknowledged')) as has_conflict
      from cashback_items ci join cashback_claims c on c.id=ci.claim_id left join lateral(
       select fbi.funding_batch_id,fb.status from funding_batch_items fbi join funding_batches fb on fb.id=fbi.funding_batch_id where fbi.cashback_item_id=ci.id order by fbi.id desc limit 1) fb on true
      left join lateral(select wr.id,wr.status from withdrawal_request_items wri join withdrawal_requests wr on wr.id=wri.withdrawal_request_id where wri.cashback_item_id=ci.id order by wr.id desc limit 1) wr on true
      where c.user_id=${userId} order by ci.created_at desc,ci.id desc limit ${input.limit} offset ${skip}`
  }else if(section==='funding'){
    totalSql=sql`select count(distinct fb.id)::int as total from funding_batches fb join funding_batch_items fbi on fbi.funding_batch_id=fb.id join cashback_items ci on ci.id=fbi.cashback_item_id join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId}`
    rowsSql=sql`select fb.id,fb.status,fb.currency,coalesce(sum(fbi.cashback_amount),0)::text as amount,count(fbi.id)::int as customer_item_count,fb.created_at,fb.confirmed_at,fb.cancelled_at,
      count(fbi.id)::int as customer_item_count,string_agg(distinct ci.id::text,', ' order by ci.id::text) as cashback_item_refs
      from funding_batches fb join funding_batch_items fbi on fbi.funding_batch_id=fb.id join cashback_items ci on ci.id=fbi.cashback_item_id join cashback_claims c on c.id=ci.claim_id
      where c.user_id=${userId} group by fb.id order by fb.created_at desc,fb.id desc limit ${input.limit} offset ${skip}`
  }else if(section==='withdrawals'){
    totalSql=sql`select count(*)::int as total from withdrawal_requests where user_id=${userId}`
    rowsSql=sql`select wr.id,wr.requested_amount_usd::text as amount,'USD' as currency,wr.status,wr.requested_at,wr.processing_at,wr.paid_at,wr.rejected_at,wr.cancelled_at,wr.failed_at,
      (select count(*)::int from withdrawal_request_items wri where wri.withdrawal_request_id=wr.id) as cashback_item_count,
      (select count(*)::int from withdrawal_payout_allocations a where a.withdrawal_request_id=wr.id) as allocation_count,
      (select count(*)::int from withdrawal_payout_allocations a join admin_actions_api.withdrawal_allocation_payout_safe e on e.allocation_id=a.id where a.withdrawal_request_id=wr.id) as payout_evidence_count,
      (select string_agg(a.method_display_name_snapshot||' '||a.amount_usd::text||' ('||a.state||case when exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id) then ', replaced' when exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.replacement_allocation_id=a.id) then ', replacement' else '' end||')',', ' order by a.id) from withdrawal_payout_allocations a where a.withdrawal_request_id=wr.id) as allocation_summary
      from withdrawal_requests wr where wr.user_id=${userId} order by wr.requested_at desc,wr.id desc limit ${input.limit} offset ${skip}`
  }else if(section==='notifications'){
    totalSql=sql`select count(*)::int as total from customer_notification_outbox where user_id=${userId}`
    rowsSql=sql`select n.id,n.event_type,n.status,n.attempt_count,n.available_at,
      case when n.status='sending' then n.locked_at when n.status='sent' then n.sent_at else null end as last_attempt_at,n.created_at,
      case when n.last_error is null then null when n.last_error='delivery_failed' then 'Delivery failed' else 'Failure recorded' end as failure_category,
      ack.acknowledged_at,(n.status='sending' and n.locked_at<now()-interval '10 minutes') as stale_lock
      from customer_notification_outbox n left join admin_actions_api.notification_acknowledgements_safe ack on ack.notification_id=n.id
      where n.user_id=${userId} order by n.created_at desc,n.id desc limit ${input.limit} offset ${skip}`
  }else if(section==='reconciliation'){
    totalSql=sql`select count(*)::int as total from order_reconciliation_api.order_financial_reconciliation_conflicts_safe where customer_id=${userId}`
    rowsSql=sql`select id,conflict_type,parent_order_id,sub_order_id,cashback_state,review_status,first_detected_at,last_observed_at,first_detection_source,last_detection_source
      from order_reconciliation_api.order_financial_reconciliation_conflicts_safe where customer_id=${userId} order by first_detected_at desc,id desc limit ${input.limit} offset ${skip}`
  }else{
    totalSql=sql`select count(*)::int as total from (
      select c.claimed_at as event_at from cashback_claims c where c.user_id=${userId}
      union all select ao.first_seen_at from affiliate_orders ao join cashback_claims c on c.order_id=ao.order_id where c.user_id=${userId}
      union all select ci.settled_at from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.settled_at is not null
      union all select ci.funded_at from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.funded_at is not null
      union all select ci.paid_at from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.paid_at is not null
      union all select ci.cancelled_at from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.cancelled_at is not null
      union all select ci.reversed_at from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.reversed_at is not null
      union all select fb.confirmed_at from funding_batches fb join funding_batch_items fbi on fbi.funding_batch_id=fb.id join cashback_items ci on ci.id=fbi.cashback_item_id join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and fb.confirmed_at is not null
      union all select wr.requested_at from withdrawal_requests wr where wr.user_id=${userId}
      union all select wr.paid_at from withdrawal_requests wr where wr.user_id=${userId} and wr.paid_at is not null
      union all select wr.failed_at from withdrawal_requests wr where wr.user_id=${userId} and wr.failed_at is not null
      union all select a.processing_at from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId} and a.processing_at is not null
      union all select a.paid_at from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId} and a.paid_at is not null
      union all select a.failed_at from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId} and a.failed_at is not null
      union all select s.created_at from admin_actions_api.withdrawal_allocation_supersession_safe s join withdrawal_payout_allocations a on a.id=s.replacement_allocation_id join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId}
      union all select n.created_at from customer_notification_outbox n where n.user_id=${userId} and n.status='failed'
      union all select x.first_detected_at from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.customer_id=${userId}
    ) events`
    rowsSql=sql`select event_at,event_type,reference,status,amount,currency,href from (
      select c.claimed_at as event_at,'Claim submitted'::text as event_type,c.order_id as reference,c.status as status,null::text as amount,null::text as currency,'/orders/'||c.order_id as href from cashback_claims c where c.user_id=${userId}
      union all select ao.first_seen_at,'Order detected',ao.sub_order_id,ao.order_status,null,null,'/orders/'||ao.order_id from affiliate_orders ao join cashback_claims c on c.order_id=ao.order_id where c.user_id=${userId}
      union all select ci.settled_at,'Cashback settled',ci.sub_order_id,ci.state,ci.cashback_amount::text,ci.source_currency,'/orders/'||c.order_id from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.settled_at is not null
      union all select ci.funded_at,'Funding confirmed',fb.id::text,fb.status,fbi.cashback_amount::text,fbi.currency,'/funding/'||fb.id from cashback_items ci join cashback_claims c on c.id=ci.claim_id join funding_batch_items fbi on fbi.cashback_item_id=ci.id join funding_batches fb on fb.id=fbi.funding_batch_id where c.user_id=${userId} and ci.funded_at is not null
      union all select ci.paid_at,'Cashback paid',ci.sub_order_id,ci.state,ci.cashback_amount::text,ci.source_currency,'/orders/'||c.order_id from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.paid_at is not null
      union all select ci.cancelled_at,'Cashback cancelled',ci.sub_order_id,ci.state,ci.cashback_amount::text,ci.source_currency,'/orders/'||c.order_id from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.cancelled_at is not null
      union all select ci.reversed_at,'Cashback reversed',ci.sub_order_id,ci.state,ci.cashback_amount::text,ci.source_currency,'/orders/'||c.order_id from cashback_items ci join cashback_claims c on c.id=ci.claim_id where c.user_id=${userId} and ci.reversed_at is not null
      union all select wr.requested_at,'Withdrawal requested',wr.id::text,wr.status,wr.requested_amount_usd::text,'USD','/withdrawals/'||wr.id from withdrawal_requests wr where wr.user_id=${userId}
      union all select wr.paid_at,'Withdrawal finalized',wr.id::text,wr.status,wr.requested_amount_usd::text,'USD','/withdrawals/'||wr.id from withdrawal_requests wr where wr.user_id=${userId} and wr.paid_at is not null
      union all select a.processing_at,'Payout allocation processing',a.id::text,a.state,a.amount_usd::text,'USD','/withdrawals/'||wr.id from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId} and a.processing_at is not null
      union all select a.paid_at,'Payout allocation paid',a.id::text,a.state,a.amount_usd::text,'USD','/withdrawals/'||wr.id from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId} and a.paid_at is not null
      union all select a.failed_at,'Payout allocation failed',a.id::text,a.state,a.amount_usd::text,'USD','/withdrawals/'||wr.id from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId} and a.failed_at is not null
      union all select s.created_at,'Payout allocation replaced',s.replacement_allocation_id::text,'supersedes '||s.original_allocation_id::text,a.amount_usd::text,'USD','/withdrawals/'||wr.id from admin_actions_api.withdrawal_allocation_supersession_safe s join withdrawal_payout_allocations a on a.id=s.replacement_allocation_id join withdrawal_requests wr on wr.id=a.withdrawal_request_id where wr.user_id=${userId}
      union all select n.created_at,'Notification failed',n.id::text,n.status,null,null,'/notifications/'||n.id from customer_notification_outbox n where n.user_id=${userId} and n.status='failed'
      union all select x.first_detected_at,'Financial reconciliation conflict',x.id::text,x.review_status,x.committed_cashback_amount::text,x.committed_currency,'/financial-reconciliation/'||x.id from order_reconciliation_api.order_financial_reconciliation_conflicts_safe x where x.customer_id=${userId}
    ) timeline where event_at is not null order by event_at desc,reference desc limit ${input.limit} offset ${skip}`
  }
  const [exists,total,result]=await Promise.all([
    db.execute<Record<string,unknown>>(sql`select exists(select 1 from users where id=${userId}) as present`),
    db.execute<Record<string,unknown>>(totalSql),db.execute<Record<string,unknown>>(rowsSql),
  ])
  if(exists.rows[0]?.present!==true) return null
  const items=result.rows.map((row)=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,
    key==='amount'||key==='exact_amount'||key==='cashback_usd'?value===null?null:decimal(value):
    value instanceof Date?iso(value):value])))
  return {items,page:input.page,limit:input.limit,total:count(total.rows[0]?.total??0)}
}

export async function listNotifications(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from customer_notification_outbox`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select id, event_type, status, attempt_count, available_at, locked_at, sent_at, created_at,
      case
        when last_error is null then null
        when last_error = 'delivery_failed' then 'Delivery failed'
        else 'Failure recorded'
      end as failure_category,
      coalesce(status = 'sending' and locked_at < now() - interval '10 minutes', false) as stale_lock
    from customer_notification_outbox order by created_at desc, id desc limit ${input.limit} offset ${offset(input)}
  `)
  return { items: result.rows.map((row) => ({
    id: count(row.id), eventType: String(row.event_type), status: String(row.status), attempts: count(row.attempt_count),
    availableAt: iso(row.available_at), lockedAt: iso(row.locked_at), sentAt: iso(row.sent_at), createdAt: iso(row.created_at),
    failureCategory: row.failure_category === null ? null : String(row.failure_category),
    staleLock: bool(row.stale_lock),
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}

export async function getAnalytics(env: AdminReadEnv) {
  const dashboard = await getDashboardMetrics(env)
  const db = createDatabase(env)
  const cashback = await db.execute<Record<string, unknown>>(sql`
    select state, count(*)::int as all_currency_count,
      count(*) filter (where source_currency = 'USD')::int as usd_item_count,
      coalesce(sum(cashback_amount) filter (where source_currency = 'USD'), 0)::text as amount_usd
    from cashback_items group by state order by state
  `)
  const withdrawals = await db.execute<Record<string, unknown>>(sql`
    select status, count(*)::int as count, coalesce(sum(requested_amount_usd), 0)::text as amount_usd
    from withdrawal_requests group by status order by status
  `)
  return {
    customers: dashboard.customers, parentOrders: dashboard.parentOrders,
    cashbackCountScope: 'all_currencies' as const,
    cashbackAmountCurrency: 'USD' as const,
    cashbackByState: cashback.rows.map((row) => ({
      state: String(row.state),
      countAllCurrencies: count(row.all_currency_count),
      usdItemCount: count(row.usd_item_count),
      amountUsd: decimal(row.amount_usd),
    })),
    withdrawalsByState: withdrawals.rows.map((row) => ({ status: String(row.status), count: count(row.count), amountUsd: decimal(row.amount_usd) })),
  }
}

export async function listWithdrawalPaymentMethods(env: AdminReadEnv) {
  const db = createDatabase(env)
  const methods = await db.execute<Record<string, unknown>>(sql`
    select id, code, display_name, enabled, payout_currency, display_order,
      minimum_allocation_usd::text, maximum_allocation_usd::text,
      destination_type, customer_instructions, admin_instructions, customer_presentation,
      created_at, updated_at
    from withdrawal_payment_methods order by display_order, id
  `)
  const audit = await db.execute<Record<string, unknown>>(sql`
    select occurred_at, actor_email, actor_role, action_type, target_reference,
      request_id, reason, outcome, before_state, after_state
    from admin_actions_api.withdrawal_method_action_audit_safe
    order by occurred_at desc, request_id desc limit 100
  `)
  return {
    methods: methods.rows.map(row => ({
      id: count(row.id), code: String(row.code), displayName: String(row.display_name),
      enabled: bool(row.enabled), payoutCurrency: String(row.payout_currency),
      displayOrder: count(row.display_order), minimumAllocationUsd: decimal(row.minimum_allocation_usd),
      maximumAllocationUsd: row.maximum_allocation_usd === null ? null : decimal(row.maximum_allocation_usd),
      destinationType: String(row.destination_type), customerInstructions: String(row.customer_instructions),
      customerPresentation: row.customer_presentation,
      adminInstructions: row.admin_instructions === null ? '' : String(row.admin_instructions),
      createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
    })),
    audit: audit.rows.map(row => ({
      occurredAt: iso(row.occurred_at), actor: row.actor_email === null ? 'Authenticated admin' : String(row.actor_email),
      actorRole: String(row.actor_role), actionType: String(row.action_type), targetReference: String(row.target_reference),
      requestId: String(row.request_id), reason: row.reason === null ? '' : String(row.reason), outcome: String(row.outcome),
      beforeState: row.before_state === null ? null : String(row.before_state),
      afterState: row.after_state === null ? null : String(row.after_state),
    })),
  }
}

export async function getReadOnlySettings(env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select version_id,setting_code,numeric_value::text as numeric_value,integer_value,
      effective_from,actor_email,actor_role,reason
    from admin_actions_api.business_setting_current_safe
    order by setting_code
  `)
  const history = await db.execute<Record<string, unknown>>(sql`
    select version_id,setting_code,numeric_value::text as numeric_value,integer_value,
      effective_from,effective_to,actor_email,actor_role,reason
    from admin_actions_api.business_setting_history_safe
    order by setting_code,effective_from desc,version_id desc
  `)
  const percent = (bps: unknown) => {
    const value = typeof bps === 'number' ? bps : Number(bps)
    if (!Number.isSafeInteger(value) || value < 1 || value > 10000) throw new Error('Invalid customer share setting.')
    const whole = Math.floor(value / 100)
    const fraction = String(value % 100).padStart(2, '0').replace(/0+$/, '')
    return fraction ? `${whole}.${fraction}` : String(whole)
  }
  const shape = (row: Record<string, unknown>) => ({
    versionId: count(row.version_id), code: String(row.setting_code),
    value: row.setting_code === 'customer_share_bps' ? percent(row.integer_value) : decimal(row.numeric_value),
    rawValue: row.setting_code === 'customer_share_bps' ? count(row.integer_value) : decimal(row.numeric_value),
    effectiveFrom: iso(row.effective_from), effectiveTo: row.effective_to == null ? null : iso(row.effective_to),
    changedBy: row.actor_email == null ? String(row.actor_role) : String(row.actor_email),
    reason: String(row.reason),
  })
  const settings = result.rows.map(shape)
  if (settings.length !== 2 || !settings.some(row => row.code === 'minimum_withdrawal_usd')
    || !settings.some(row => row.code === 'customer_share_bps')) throw new Error('Required business settings are unavailable.')
  return {
    targetMarket: env.ALIEXPRESS_SHIP_TO_COUNTRY ?? 'DZ',
    settings,
    history: history.rows.map(shape),
    mode: 'versioned_business_rules' as const,
  }
}
