import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import type { AnalyticsPeriod } from './analytics-query'
import type { AdminReadEnv } from './read-service'

const CURRENCY = /^[A-Z]{3,12}$/

export interface TreasuryQuery {
  period: AnalyticsPeriod
  currency: string | null
}

export function parseTreasuryCurrency(value: string | null): string | null | undefined {
  if (value === null || value === '') return null
  const normalized = value.trim().toUpperCase()
  return CURRENCY.test(normalized) ? normalized : undefined
}

function exactDecimal(value: unknown): string {
  if (value === null || value === undefined) return '0'
  if (typeof value !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value.trim())) {
    throw new Error('Treasury money must be an exact decimal string.')
  }
  return value.trim()
}

function safeCount(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(String(value))
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Treasury count is invalid.')
  return parsed
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const parsed = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(parsed.getTime())) throw new Error('Treasury timestamp is invalid.')
  return parsed.toISOString()
}

export interface CanonicalTreasuryEconomics {
  currency: string
  grossProviderCommission: string
  customerCashbackCost: string
  cashlyGrossShare: string
}

/**
 * The sole period-settlement calculation used by Treasury and Business Analytics.
 * It reads the frozen settlement snapshots; it never consults today's share setting.
 */
export async function getCanonicalTreasuryPeriodEconomics(
  start: string,
  end: string,
  env: AdminReadEnv,
  currency: string | null = null,
): Promise<CanonicalTreasuryEconomics[]> {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select ci.source_currency currency,
      coalesce(sum(ci.source_commission),0)::text gross_provider_commission,
      coalesce(sum(ci.cashback_amount),0)::text customer_cashback_cost,
      coalesce(sum(ci.source_commission-ci.cashback_amount),0)::text cashly_gross_share
    from cashback_items ci
    where ci.settled_at>=${start}::timestamptz and ci.settled_at<${end}::timestamptz
      and ci.state not in ('cancelled','reversed')
      and ci.source_currency is not null
      and (${currency}::text is null or ci.source_currency=${currency})
    group by ci.source_currency order by ci.source_currency
  `)
  return result.rows.map(row => ({
    currency:String(row.currency),
    grossProviderCommission:exactDecimal(row.gross_provider_commission),
    customerCashbackCost:exactDecimal(row.customer_cashback_cost),
    cashlyGrossShare:exactDecimal(row.cashly_gross_share),
  }))
}

export async function getTreasury(query: TreasuryQuery, env: AdminReadEnv) {
  const db = createDatabase(env)
  const { start, end } = query.period
  const currency = query.currency
  const [snapshot, periodEconomics, flows, health] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      with currencies as (
        select distinct source_currency currency from cashback_items where source_currency is not null
        union select distinct ao.settled_currency from cashback_items ci
          join affiliate_orders ao on ao.sub_order_id=ci.sub_order_id
          where ci.state='pending' and ao.settled_currency is not null
        union select coalesce(${currency}::text,'USD')
      ), provisional_economics as (
        select ao.settled_currency currency,
          sum(ao.estimated_paid_commission)::text estimated_aliexpress_commission,
          sum(ao.estimated_paid_commission*ci.customer_share_bps/10000)::text estimated_customer_cashback,
          sum(ao.estimated_paid_commission-(ao.estimated_paid_commission*ci.customer_share_bps/10000))::text estimated_cashly_gross_share,
          count(*)::int pending_item_count
        from cashback_items ci join affiliate_orders ao on ao.sub_order_id=ci.sub_order_id
        where ci.state='pending' and ci.cashback_amount is null
          and ao.order_status in ('Payment Completed','Buyer Confirmed Receipt')
          and ao.estimated_paid_commission is not null and ao.estimated_paid_commission>=0
          and ao.estimated_paid_commission<>'NaN'::numeric and ao.estimated_paid_commission<'Infinity'::numeric
          and ao.settled_currency is not null
        group by ao.settled_currency
      )
      select c.currency,
        coalesce(pe.estimated_aliexpress_commission,'0')::text estimated_aliexpress_commission,
        coalesce(pe.estimated_customer_cashback,'0')::text estimated_customer_cashback,
        coalesce(pe.estimated_cashly_gross_share,'0')::text estimated_cashly_gross_share,
        coalesce(sum(ci.cashback_amount) filter(where ci.state='settled_waiting_withdrawal'),0)::text settled_waiting_funding,
        coalesce(sum(ci.cashback_amount) filter(where ci.state='available'),0)::text available_liability,
        coalesce(sum(ci.cashback_amount) filter(where ci.state='reserved_for_withdrawal'),0)::text reserved_liability,
        coalesce(sum(ci.cashback_amount) filter(where ci.state in ('available','reserved_for_withdrawal')),0)::text funded_payable_liability,
        coalesce(sum(ci.cashback_amount) filter(where ci.state in ('settled_waiting_withdrawal','available','reserved_for_withdrawal')),0)::text total_earned_outstanding_liability,
        coalesce(sum(ci.cashback_amount) filter(where ci.state='paid'),0)::text paid_historical,
        coalesce(pe.pending_item_count,0)::int pending_item_count,
        count(ci.id) filter(where ci.state='settled_waiting_withdrawal')::int settled_waiting_count,
        count(ci.id) filter(where ci.state='available')::int available_item_count,
        count(ci.id) filter(where ci.state='reserved_for_withdrawal')::int reserved_item_count,
        case when c.currency='USD' then (select count(*)::int from withdrawal_requests where status in ('requested','processing')) else 0 end active_withdrawal_count
      from currencies c left join cashback_items ci on ci.source_currency=c.currency
      left join provisional_economics pe on pe.currency=c.currency
      where (${currency}::text is null or c.currency=${currency})
      group by c.currency,pe.estimated_aliexpress_commission,pe.estimated_customer_cashback,pe.estimated_cashly_gross_share,pe.pending_item_count
      order by c.currency
    `),
    getCanonicalTreasuryPeriodEconomics(start,end,env,currency),
    db.execute<Record<string, unknown>>(sql`
      with currencies as (
        select source_currency currency from cashback_items where settled_at>=${start}::timestamptz and settled_at<${end}::timestamptz and source_currency is not null
        union select currency from funding_batches where confirmed_at>=${start}::timestamptz and confirmed_at<${end}::timestamptz
        union select 'USD' where exists(select 1 from withdrawal_requests where paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz)
        union select coalesce(${currency}::text,'USD')
      )
      select c.currency,
        coalesce((select sum(ci.cashback_amount) from cashback_items ci
          where ci.settled_at>=${start}::timestamptz and ci.settled_at<${end}::timestamptz
            and ci.source_currency=c.currency and ci.state not in ('cancelled','reversed')),0)::text authoritative_settlements,
        coalesce((select sum(fb.funded_cashback_total) from funding_batches fb
          where fb.status='confirmed' and fb.confirmed_at>=${start}::timestamptz and fb.confirmed_at<${end}::timestamptz
            and fb.currency=c.currency),0)::text funding_confirmed,
        case when c.currency='USD' then coalesce((select sum(w.requested_amount_usd) from withdrawal_requests w
          where w.status='paid' and w.paid_at>=${start}::timestamptz and w.paid_at<${end}::timestamptz),0)::text else '0' end finalized_customer_payouts
      from currencies c where (${currency}::text is null or c.currency=${currency}) order by c.currency
    `),
    db.execute<Record<string, unknown>>(sql`
      with invariant_counts as (
        select
          (select count(*)::int from cashback_items ci where ci.state in ('settled_waiting_withdrawal','available','reserved_for_withdrawal','paid') and
            (ci.source_currency is null or ci.source_commission is null or ci.cashback_amount is null or ci.settled_at is null
             or ci.source_commission<0 or ci.cashback_amount<0
             or ci.source_commission='NaN'::numeric or ci.cashback_amount='NaN'::numeric
             or ci.source_commission>='Infinity'::numeric or ci.cashback_amount>='Infinity'::numeric
             or ci.cashback_amount is distinct from ci.source_commission*ci.customer_share_bps/10000)) committed_formula_mismatch,
          (select count(*)::int from cashback_items ci where ci.state='available' and not exists(
            select 1 from funding_batch_items fbi join funding_batches fb on fb.id=fbi.funding_batch_id
            where fbi.cashback_item_id=ci.id and fbi.reservation_state='funded' and fb.status='confirmed')) available_missing_funding,
          (select count(*)::int from cashback_items ci where ci.state='reserved_for_withdrawal' and
            (select count(*) from withdrawal_request_items wri join withdrawal_requests wr on wr.id=wri.withdrawal_request_id
             where wri.cashback_item_id=ci.id and wr.status in ('requested','processing'))<>1) reserved_mapping_mismatch,
          (select count(*)::int from withdrawal_requests wr where wr.status in ('requested','processing') and
            coalesce((select sum(wri.cashback_amount_usd) from withdrawal_request_items wri where wri.withdrawal_request_id=wr.id),0) is distinct from wr.requested_amount_usd) active_withdrawal_sum_mismatch,
          (select count(*)::int from withdrawal_requests wr where wr.status in ('requested','processing') and wr.allocation_model='split' and
            coalesce((select sum(a.amount_usd) from withdrawal_payout_allocations a where a.withdrawal_request_id=wr.id and not exists(
              select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id)),0) is distinct from wr.requested_amount_usd) split_allocation_sum_mismatch,
          (select count(*)::int from withdrawal_requests wr where wr.status='paid' and exists(
            select 1 from withdrawal_request_items wri join cashback_items ci on ci.id=wri.cashback_item_id
            where wri.withdrawal_request_id=wr.id and ci.state='reserved_for_withdrawal')) paid_parent_reserved_item,
          (select count(*)::int from withdrawal_requests wr where wr.status in ('rejected','cancelled','failed') and exists(
            select 1 from withdrawal_request_items wri join cashback_items ci on ci.id=wri.cashback_item_id
            where wri.withdrawal_request_id=wr.id and ci.state='reserved_for_withdrawal')) released_parent_reserved_item,
          (select count(*)::int from funding_batches fb where fb.status='confirmed' and (
            coalesce((select sum(fbi.cashback_amount) from funding_batch_items fbi where fbi.funding_batch_id=fb.id and fbi.reservation_state='funded'),0) is distinct from fb.funded_cashback_total
            or fb.net_received_amount is distinct from fb.funded_cashback_total)) funding_batch_total_mismatch,
          (select count(*)::int from (select cashback_item_id from funding_batch_items where reservation_state in ('active','funded') group by cashback_item_id having count(*)>1) duplicates) duplicate_funding_mapping,
          (select count(*)::int from cashback_items ci where ci.customer_share_bps<0 or ci.customer_share_bps>10000
            or (ci.state='pending' and (ci.cashback_amount is not null or ci.settled_at is not null))
            or (ci.state='available' and ci.funded_at is null)
            or (ci.state='paid' and ci.paid_at is null)
            or (ci.state='cancelled' and ci.cancelled_at is null)
            or (ci.state='reversed' and ci.reversed_at is null)) invalid_lifecycle_fields
      ) select *,
        committed_formula_mismatch+available_missing_funding+reserved_mapping_mismatch+active_withdrawal_sum_mismatch+
        split_allocation_sum_mismatch+paid_parent_reserved_item+released_parent_reserved_item+funding_batch_total_mismatch+
        duplicate_funding_mapping+invalid_lifecycle_fields treasury_invariant_violations,
        (select min(settled_at) from cashback_items where state='settled_waiting_withdrawal') oldest_waiting_funding,
        (select count(*)::int from withdrawal_requests where status in ('requested','processing')) active_withdrawal_count,
        coalesce((select sum(cashback_amount) from cashback_items where state='reserved_for_withdrawal' and source_currency='USD'),0)::text active_reserved_amount_usd,
        (select count(*)::int from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id
          where a.state='paid' and wr.status<>'paid' and not exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id)) paid_legs_awaiting_parent,
        (select count(*)::int from withdrawal_payout_allocations a join withdrawal_requests wr on wr.id=a.withdrawal_request_id
          where a.state='failed' and wr.status='processing' and not exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id)) failed_effective_allocations,
        (select count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts_safe where review_status in ('open','acknowledged')) reconciliation_conflicts
      from invariant_counts
    `),
  ])

  const economicsByCurrency = new Map(periodEconomics.map(row => [row.currency,row]))
  const flowsByCurrency = new Map(flows.rows.map(row => [String(row.currency),row]))
  const h = health.rows[0] ?? {}
  return {
    period:query.period,
    currencyFilter:currency,
    snapshot:snapshot.rows.map(row => ({
      currency:String(row.currency), estimatedAliExpressCommission:exactDecimal(row.estimated_aliexpress_commission),
      estimatedCustomerCashback:exactDecimal(row.estimated_customer_cashback),
      estimatedCashlyGrossShare:exactDecimal(row.estimated_cashly_gross_share),
      settledWaitingFunding:exactDecimal(row.settled_waiting_funding), availableLiability:exactDecimal(row.available_liability),
      reservedLiability:exactDecimal(row.reserved_liability), fundedPayableLiability:exactDecimal(row.funded_payable_liability),
      totalEarnedOutstandingLiability:exactDecimal(row.total_earned_outstanding_liability), paidHistorical:exactDecimal(row.paid_historical),
      pendingItemCount:safeCount(row.pending_item_count),settledWaitingCount:safeCount(row.settled_waiting_count),
      availableItemCount:safeCount(row.available_item_count),reservedItemCount:safeCount(row.reserved_item_count),activeWithdrawalCount:safeCount(row.active_withdrawal_count),
    })),
    periodFlows:[...new Set([...flowsByCurrency.keys(),...economicsByCurrency.keys()])].sort().map(code => {
      const flow=flowsByCurrency.get(code), economics=economicsByCurrency.get(code)
      return {currency:code,authoritativeSettlements:exactDecimal(flow?.authoritative_settlements),fundingConfirmed:exactDecimal(flow?.funding_confirmed),
        finalizedCustomerPayouts:exactDecimal(flow?.finalized_customer_payouts),grossProviderCommission:economics?.grossProviderCommission??'0',
        customerCashbackCost:economics?.customerCashbackCost??'0',cashlyGrossShare:economics?.cashlyGrossShare??'0'}
    }),
    invariants:{
      committedFormulaMismatch:safeCount(h.committed_formula_mismatch),availableMissingFunding:safeCount(h.available_missing_funding),
      reservedMappingMismatch:safeCount(h.reserved_mapping_mismatch),activeWithdrawalSumMismatch:safeCount(h.active_withdrawal_sum_mismatch),
      splitAllocationSumMismatch:safeCount(h.split_allocation_sum_mismatch),paidParentReservedItem:safeCount(h.paid_parent_reserved_item),
      releasedParentReservedItem:safeCount(h.released_parent_reserved_item),fundingBatchTotalMismatch:safeCount(h.funding_batch_total_mismatch),
      duplicateFundingMapping:safeCount(h.duplicate_funding_mapping),invalidLifecycleFields:safeCount(h.invalid_lifecycle_fields),
      total:safeCount(h.treasury_invariant_violations),
    },
    operations:{oldestWaitingFunding:iso(h.oldest_waiting_funding),activeWithdrawalCount:safeCount(h.active_withdrawal_count),
      activeReservedAmountUsd:exactDecimal(h.active_reserved_amount_usd),paidLegsAwaitingParent:safeCount(h.paid_legs_awaiting_parent),
      failedEffectiveAllocations:safeCount(h.failed_effective_allocations),reconciliationConflicts:safeCount(h.reconciliation_conflicts)},
    accountingBasis:{currentSnapshot:true,historicalAsOf:false,realizedCashAvailable:false,moneyRepresentation:'decimal_string' as const},
  }
}
