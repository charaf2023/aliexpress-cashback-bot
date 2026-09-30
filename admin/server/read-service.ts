import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { normalizeExactDecimalResult } from '../../src/cashback/balance'
import { describeWithdrawalProcessingEligibility, describeWithdrawalRejectionEligibility } from './withdrawal-read-model'
import {
  describeAllocationReconciliation,
  describeWithdrawalAllocationConsistency,
  type SafeWithdrawalAllocation,
} from './withdrawal-allocation-read-model'

export interface AdminReadEnv extends DatabaseEnv {
  ALIEXPRESS_SHIP_TO_COUNTRY?: string
  CUSTOMER_COMMISSION_SHARE_PERCENT?: string
  CUSTOMER_MIN_WITHDRAWAL_USD?: string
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
    providerStatuses: row.provider_statuses === null ? [] : String(row.provider_statuses).split(', '),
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
      item.item_count, item.pending_usd, item.waiting_usd, item.available_usd,
      item.reserved_usd, item.paid_usd, item.financially_locked, item.needs_review
    from cashback_claims c
    inner join users u on u.id = c.user_id
    cross join lateral (
      select count(*)::int as affiliate_order_count,
        string_agg(distinct order_status, ', ' order by order_status) as provider_statuses,
        max(last_synced_at) as last_synced_at
      from affiliate_orders where order_id = c.order_id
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
      fb.id as funding_batch_id, fb.status as funding_status,
      wr.id as withdrawal_id, wr.status as withdrawal_status,
      case when ci.state in ('available','reserved_for_withdrawal','paid') then 'committed'
        when ci.state='settled_waiting_withdrawal' then 'settlement_snapshot'
        else 'provisional' end as financial_lock_level,
      array_remove(array[
        case when ao.order_id is distinct from c.order_id then 'Parent/sub-order relationship mismatch' end,
        case when ao.tracking_id is distinct from 'bot' or ao.ship_to_country is distinct from ${env.ALIEXPRESS_SHIP_TO_COUNTRY ?? 'DZ'} then 'Tracking or country mismatch' end,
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
        and a.destination_type_snapshot in ('usdt_wallet','mobile_topup','account_identifier')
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
      const supportedDestination = ['usdt_wallet', 'mobile_topup'].includes(allocation.destinationType)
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
  const filters = sql`(${input.status === undefined} or b.status=${input.status})
    and (${input.currency === undefined} or b.currency=${input.currency})
    and (${input.createdFrom === undefined} or b.created_at >= ${input.createdFrom}::date)
    and (${input.createdTo === undefined} or b.created_at < (${input.createdTo}::date + interval '1 day'))
    and (${input.confirmedFrom === undefined} or (b.confirmed_at is not null and b.confirmed_at >= ${input.confirmedFrom}::date))
    and (${input.confirmedTo === undefined} or (b.confirmed_at is not null and b.confirmed_at < (${input.confirmedTo}::date + interval '1 day')))
    and (${input.stale === undefined} or (b.status='draft' and (b.created_at < now() - make_interval(days => ${staleDays}))=${input.stale}))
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

export async function listUsers(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const search = input.search?.trim() ?? ''
  const pattern = `%${search}%`
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from users where ${search === ''} or telegram_user_id ilike ${pattern}`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select u.id, u.telegram_user_id, u.created_at,
      orders.order_count, withdrawals.withdrawal_count,
      balances.pending_usd, balances.waiting_usd, balances.available_usd
    from users u
    cross join lateral (select count(*)::int as order_count from cashback_claims where user_id = u.id) orders
    cross join lateral (select count(*)::int as withdrawal_count from withdrawal_requests where user_id = u.id) withdrawals
    cross join lateral (
      select
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'pending' and ci.source_currency = 'USD'), 0)::text as pending_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'settled_waiting_withdrawal' and ci.source_currency = 'USD'), 0)::text as waiting_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'available' and ci.source_currency = 'USD'), 0)::text as available_usd
      from cashback_claims c left join cashback_items ci on ci.claim_id = c.id where c.user_id = u.id
    ) balances
    where ${search === ''} or u.telegram_user_id ilike ${pattern}
    order by u.created_at desc, u.id desc limit ${input.limit} offset ${offset(input)}
  `)
  return { items: result.rows.map((row) => ({
    id: count(row.id), customer: maskIdentifier(String(row.telegram_user_id)), joinedAt: iso(row.created_at),
    orderCount: count(row.order_count), withdrawalCount: count(row.withdrawal_count),
    pendingUsd: decimal(row.pending_usd), waitingFundingUsd: decimal(row.waiting_usd), availableUsd: decimal(row.available_usd),
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}

export async function getUserDetail(id: number, env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select u.id, u.telegram_user_id, u.created_at,
      (select count(*)::int from cashback_claims where user_id = u.id) as order_count,
      (select count(*)::int from withdrawal_requests where user_id = u.id) as withdrawal_count,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'pending' and ci.source_currency = 'USD'), 0)::text as pending_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'settled_waiting_withdrawal' and ci.source_currency = 'USD'), 0)::text as waiting_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'available' and ci.source_currency = 'USD'), 0)::text as available_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'reserved_for_withdrawal' and ci.source_currency = 'USD'), 0)::text as reserved_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'paid' and ci.source_currency = 'USD'), 0)::text as paid_usd
    from users u
    left join cashback_claims c on c.user_id = u.id
    left join cashback_items ci on ci.claim_id = c.id
    where u.id = ${id} group by u.id limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  return {
    id: count(row.id), customer: maskIdentifier(String(row.telegram_user_id)), joinedAt: iso(row.created_at),
    orderCount: count(row.order_count), withdrawalCount: count(row.withdrawal_count),
    pendingUsd: decimal(row.pending_usd), waitingFundingUsd: decimal(row.waiting_usd), availableUsd: decimal(row.available_usd),
    reservedUsd: decimal(row.reserved_usd), paidUsd: decimal(row.paid_usd),
  }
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
      destination_type, customer_instructions, admin_instructions,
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

export function getReadOnlySettings(env: AdminReadEnv) {
  return {
    targetMarket: env.ALIEXPRESS_SHIP_TO_COUNTRY ?? 'DZ',
    customerCashbackSharePercent: env.CUSTOMER_COMMISSION_SHARE_PERCENT ?? '30',
    minimumWithdrawalUsd: env.CUSTOMER_MIN_WITHDRAWAL_USD ?? '5',
    mode: 'read_only' as const,
  }
}
