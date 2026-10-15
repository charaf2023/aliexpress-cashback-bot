import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import type { AdminReadEnv, PageResult } from './read-service'
import type { AnalyticsPeriod } from './analytics-query'
import { getCanonicalTreasuryPeriodEconomics } from './treasury-read-service'
import { EXCEPTION_THRESHOLDS } from './exception-thresholds'

function decimal(value: unknown): string {
  if (value === null || value === undefined) return '0'
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('Analytics decimal has an invalid runtime type.')
    return String(value)
  }
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    throw new Error('Analytics value is not an exact decimal string.')
  }
  return value.trim()
}

function count(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(String(value))
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Analytics count result is invalid.')
  return parsed
}

function nullableDecimal(value: unknown): string | null {
  return value === null || value === undefined ? null : decimal(value)
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const parsed = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(parsed.getTime())) throw new Error('Analytics timestamp is invalid.')
  return parsed.toISOString()
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Analytics boolean result is invalid.')
  return value
}

function textOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function metric(value: unknown, previous: unknown, change: unknown) {
  return { value: decimal(value), previous: decimal(previous), changePercent: nullableDecimal(change) }
}

export interface CanonicalWithdrawalExecutiveSummary {
  requestedCount: number
  requestedUsd: string
  processingCount: number
  processingUsd: string
  paidCount: number
  paidUsd: string
  failedCount: number
  rejectedCount: number
  overdueRequestedCount: number
  overdueProcessingCount: number
  medianPayoutSeconds: string | null
  p90PayoutSeconds: string | null
  payoutDurationSampleCount: number
  negativePayoutDurationCount: number
}

/** Parent-withdrawal-only executive summary. Allocation legs are intentionally absent. */
export async function getCanonicalWithdrawalExecutiveSummary(
  start: string,
  end: string,
  referenceTime: string,
  env: AdminReadEnv,
): Promise<CanonicalWithdrawalExecutiveSummary> {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    with paid_durations as (
      select extract(epoch from (paid_at-requested_at)) duration_seconds
      from withdrawal_requests
      where status='paid' and paid_at is not null
        and paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz
    ), valid_durations as (
      select duration_seconds from paid_durations where duration_seconds>=0
    ) select
      count(*) filter(where status='requested')::int requested_count,
      coalesce(sum(requested_amount_usd) filter(where status='requested'),0)::text requested_usd,
      count(*) filter(where status='processing')::int processing_count,
      coalesce(sum(requested_amount_usd) filter(where status='processing'),0)::text processing_usd,
      count(*) filter(where status='paid' and paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz)::int paid_count,
      coalesce(sum(requested_amount_usd) filter(where status='paid' and paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz),0)::text paid_usd,
      count(*) filter(where status='failed')::int failed_count,
      count(*) filter(where status='rejected')::int rejected_count,
      count(*) filter(where status='requested' and requested_at<=${referenceTime}::timestamptz-(${EXCEPTION_THRESHOLDS.withdrawalRequestedAttentionSeconds}::text||' seconds')::interval)::int overdue_requested_count,
      count(*) filter(where status='processing' and processing_at<=${referenceTime}::timestamptz-(${EXCEPTION_THRESHOLDS.withdrawalProcessingAttentionSeconds}::text||' seconds')::interval)::int overdue_processing_count,
      (select round((percentile_cont(0.5) within group(order by duration_seconds))::numeric,3)::text from valid_durations) median_payout_seconds,
      (select round((percentile_cont(0.9) within group(order by duration_seconds))::numeric,3)::text from valid_durations) p90_payout_seconds,
      (select count(*)::int from valid_durations) payout_duration_sample_count,
      (select count(*)::int from paid_durations where duration_seconds<0) negative_payout_duration_count
    from withdrawal_requests
  `)
  const row=result.rows[0]??{}
  return {
    requestedCount:count(row.requested_count),requestedUsd:decimal(row.requested_usd),
    processingCount:count(row.processing_count),processingUsd:decimal(row.processing_usd),
    paidCount:count(row.paid_count),paidUsd:decimal(row.paid_usd),failedCount:count(row.failed_count),rejectedCount:count(row.rejected_count),
    overdueRequestedCount:count(row.overdue_requested_count),overdueProcessingCount:count(row.overdue_processing_count),
    medianPayoutSeconds:nullableDecimal(row.median_payout_seconds),p90PayoutSeconds:nullableDecimal(row.p90_payout_seconds),
    payoutDurationSampleCount:count(row.payout_duration_sample_count),negativePayoutDurationCount:count(row.negative_payout_duration_count),
  }
}

export async function getCanonicalWithdrawalFlowTrend(
  start:string,
  end:string,
  granularity:'day'|'week',
  env:AdminReadEnv,
) {
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    with buckets as (
      select bucket_utc at time zone 'UTC' bucket from generate_series(
        date_trunc(${granularity},${start}::timestamptz at time zone 'UTC'),
        date_trunc(${granularity},(${end}::timestamptz-interval '1 microsecond') at time zone 'UTC'),
        case ${granularity} when 'day' then interval '1 day' else interval '1 week' end) bucket_utc
    ), requested as (
      select date_trunc(${granularity},requested_at at time zone 'UTC') at time zone 'UTC' bucket,sum(requested_amount_usd) amount
      from withdrawal_requests where requested_at>=${start}::timestamptz and requested_at<${end}::timestamptz group by 1
    ), paid as (
      select date_trunc(${granularity},paid_at at time zone 'UTC') at time zone 'UTC' bucket,sum(requested_amount_usd) amount
      from withdrawal_requests where status='paid' and paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz group by 1
    ) select b.bucket,coalesce(r.amount,0)::text requested_usd,coalesce(p.amount,0)::text paid_usd
    from buckets b left join requested r using(bucket) left join paid p using(bucket) order by b.bucket
  `)
  return result.rows.map(row=>({bucket:iso(row.bucket)??'',requestedUsd:decimal(row.requested_usd),paidUsd:decimal(row.paid_usd)}))
}

export async function getBusinessAnalytics(period: AnalyticsPeriod, env: AdminReadEnv) {
  const db = createDatabase(env)
  const start = period.start
  const end = period.end
  const previousStart = period.previousStart ?? period.start
  const previousEnd = period.previousEnd ?? period.start
  const granularity = period.granularity
  const [currentTreasuryEconomics, previousTreasuryEconomics] = await Promise.all([
    getCanonicalTreasuryPeriodEconomics(start,end,env,'USD'),
    getCanonicalTreasuryPeriodEconomics(previousStart,previousEnd,env,'USD'),
  ])
  const currentEconomics=currentTreasuryEconomics[0]??{grossProviderCommission:'0',customerCashbackCost:'0',cashlyGrossShare:'0'}
  const previousEconomics=previousTreasuryEconomics[0]??{grossProviderCommission:'0',customerCashbackCost:'0',cashlyGrossShare:'0'}

  const [summary, series, growth, liability, cashbackActivity, customers, funding, withdrawals, methods, expenses, expenseDimensions, expenseTrend, warnings] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      with ranges(label,start_at,end_at) as (values
        ('current'::text,${start}::timestamptz,${end}::timestamptz),
        ('previous'::text,${previousStart}::timestamptz,${previousEnd}::timestamptz)
      ), metrics as (
        select r.label,
          coalesce((select sum(coalesce(ao.estimated_finished_commission,ao.estimated_paid_commission))
            from affiliate_orders ao where ao.first_seen_at>=r.start_at and ao.first_seen_at<r.end_at
              and ao.settled_currency='USD' and ao.order_status<>'Invalid'),0) observed_commission,
          case when r.label='current' then ${currentEconomics.grossProviderCommission}::numeric else ${previousEconomics.grossProviderCommission}::numeric end settled_commission,
          case when r.label='current' then ${currentEconomics.customerCashbackCost}::numeric else ${previousEconomics.customerCashbackCost}::numeric end cashback_cost,
          coalesce((select sum(e.reporting_amount_usd) from admin_actions_api.business_expenses_safe e
            where e.incurred_at>=r.start_at and e.incurred_at<r.end_at and e.status='active'),0) operating_expenses,
          coalesce((select sum(e.reporting_amount_usd) from admin_actions_api.business_expenses_safe e
            where e.incurred_at>=r.start_at and e.incurred_at<r.end_at and e.status='active'
              and e.category_code='marketing'),0) marketing_expenses,
          (select count(*)::numeric from affiliate_orders ao where ao.first_seen_at>=r.start_at and ao.first_seen_at<r.end_at) orders,
          (select count(*)::numeric from users u where u.created_at>=r.start_at and u.created_at<r.end_at) new_users,
          (select count(distinct c.user_id)::numeric from cashback_claims c join affiliate_orders ao on ao.order_id=c.order_id
            where ao.first_seen_at>=r.start_at and ao.first_seen_at<r.end_at and ao.order_status<>'Invalid') purchasing_users,
          (select count(*)::numeric from cashback_claims c where c.claimed_at>=r.start_at and c.claimed_at<r.end_at) claims
        from ranges r
      ), shaped as (
        select *, settled_commission-cashback_cost gross_margin,
          settled_commission-cashback_cost-operating_expenses estimated_net_profit,
          settled_commission-cashback_cost-marketing_expenses profit_after_marketing
        from metrics
      ), pivot as (
        select
          max(observed_commission) filter(where label='current') c_observed,max(observed_commission) filter(where label='previous') p_observed,
          max(settled_commission) filter(where label='current') c_settled,max(settled_commission) filter(where label='previous') p_settled,
          max(cashback_cost) filter(where label='current') c_cashback,max(cashback_cost) filter(where label='previous') p_cashback,
          max(gross_margin) filter(where label='current') c_margin,max(gross_margin) filter(where label='previous') p_margin,
          max(operating_expenses) filter(where label='current') c_expenses,max(operating_expenses) filter(where label='previous') p_expenses,
          max(estimated_net_profit) filter(where label='current') c_profit,max(estimated_net_profit) filter(where label='previous') p_profit,
          max(marketing_expenses) filter(where label='current') c_marketing,max(marketing_expenses) filter(where label='previous') p_marketing,
          max(profit_after_marketing) filter(where label='current') c_after_marketing,max(profit_after_marketing) filter(where label='previous') p_after_marketing,
          max(orders) filter(where label='current') c_orders,max(orders) filter(where label='previous') p_orders,
          max(new_users) filter(where label='current') c_new_users,max(new_users) filter(where label='previous') p_new_users,
          max(purchasing_users) filter(where label='current') c_purchasing,max(purchasing_users) filter(where label='previous') p_purchasing,
          max(claims) filter(where label='current') c_claims,max(claims) filter(where label='previous') p_claims
        from shaped
      ) select *,
        case when p_settled=0 then null else round((c_settled-p_settled)/abs(p_settled)*100,1)::text end settled_change,
        case when p_cashback=0 then null else round((c_cashback-p_cashback)/abs(p_cashback)*100,1)::text end cashback_change,
        case when p_margin=0 then null else round((c_margin-p_margin)/abs(p_margin)*100,1)::text end margin_change,
        case when p_expenses=0 then null else round((c_expenses-p_expenses)/abs(p_expenses)*100,1)::text end expenses_change,
        case when p_profit=0 then null else round((c_profit-p_profit)/abs(p_profit)*100,1)::text end profit_change,
        case when p_orders=0 then null else round((c_orders-p_orders)/p_orders*100,1)::text end orders_change,
        case when p_new_users=0 then null else round((c_new_users-p_new_users)/p_new_users*100,1)::text end new_users_change,
        case when c_new_users=0 then null else round(c_marketing/c_new_users,6)::text end new_user_cac,
        case when c_purchasing=0 then null else round(c_marketing/c_purchasing,6)::text end purchasing_user_cac,
        case when c_marketing=0 then null else round(c_settled/c_marketing,6)::text end blended_roas,
        case when c_orders=0 then null else round(c_settled/c_orders,6)::text end avg_commission_order,
        case when c_orders=0 then null else round(c_cashback/c_orders,6)::text end avg_cashback_order,
        case when c_orders=0 then null else round(c_margin/c_orders,6)::text end avg_margin_order,
        (select count(*)::int from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz and order_status<>'Invalid') valid_orders,
        (select count(*)::int from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz and order_status='Invalid') invalid_orders,
        (select count(*)::int from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz and order_status='Completed Settlement') settled_orders,
        case when c_orders=0 then null else round((select count(*)::numeric from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz and order_status='Invalid')/c_orders*100,1)::text end invalid_order_rate
      from pivot
    `),
    db.execute<Record<string, unknown>>(sql`
      with buckets as (
        select bucket_utc at time zone 'UTC' bucket from generate_series(
          date_trunc(${granularity},${start}::timestamptz at time zone 'UTC'),
          date_trunc(${granularity},(${end}::timestamptz-interval '1 microsecond') at time zone 'UTC'),
          case ${granularity} when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end) bucket_utc
      ), revenue as (
        select date_trunc(${granularity},settled_at at time zone 'UTC') at time zone 'UTC' bucket,
          sum(source_commission) commission,sum(cashback_amount) cashback
        from cashback_items where settled_at>=${start}::timestamptz and settled_at<${end}::timestamptz
          and source_currency='USD' and state not in ('cancelled','reversed') group by 1
      ), costs as (
        select date_trunc(${granularity},incurred_at at time zone 'UTC') at time zone 'UTC' bucket,sum(reporting_amount_usd) expenses
        from admin_actions_api.business_expenses_safe where incurred_at>=${start}::timestamptz
          and incurred_at<${end}::timestamptz and status='active' group by 1
      ), values as (
        select b.bucket,coalesce(r.commission,0) commission,coalesce(r.cashback,0) cashback,
          coalesce(r.commission,0)-coalesce(r.cashback,0) margin,coalesce(c.expenses,0) expenses,
          coalesce(r.commission,0)-coalesce(r.cashback,0)-coalesce(c.expenses,0) profit
        from buckets b left join revenue r using(bucket) left join costs c using(bucket)
      ), scaled as (select *,greatest(max(abs(commission)) over(),max(abs(margin)) over(),max(abs(profit)) over(),1) peak from values)
      select bucket,commission::text,cashback::text,margin::text,expenses::text,profit::text,
        round(abs(commission)/peak*100,2)::text commission_scale,
        round(abs(margin)/peak*100,2)::text margin_scale,
        round(abs(profit)/peak*100,2)::text profit_scale
      from scaled order by bucket
    `),
    db.execute<Record<string, unknown>>(sql`
      with buckets as (
        select bucket_utc at time zone 'UTC' bucket from generate_series(
          date_trunc(${granularity},${start}::timestamptz at time zone 'UTC'),
          date_trunc(${granularity},(${end}::timestamptz-interval '1 microsecond') at time zone 'UTC'),
          case ${granularity} when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end) bucket_utc
      ), o as (
        select date_trunc(${granularity},first_seen_at at time zone 'UTC') at time zone 'UTC' bucket,count(*)::int orders,
          count(*) filter(where order_status='Invalid')::int invalid_orders,
          count(*) filter(where order_status<>'Invalid')::int valid_orders,
          count(*) filter(where order_status='Completed Settlement')::int settled_orders
        from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz group by 1
      ), u as (
        select date_trunc(${granularity},created_at at time zone 'UTC') at time zone 'UTC' bucket,count(*)::int new_users
        from users where created_at>=${start}::timestamptz and created_at<${end}::timestamptz group by 1
      ) select b.bucket,coalesce(o.orders,0)::int orders,coalesce(o.valid_orders,0)::int valid_orders,
        coalesce(o.invalid_orders,0)::int invalid_orders,coalesce(o.settled_orders,0)::int settled_orders,
        coalesce(u.new_users,0)::int new_users
      from buckets b left join o using(bucket) left join u using(bucket) order by b.bucket
    `),
    db.execute<Record<string, unknown>>(sql`
      select state,count(*)::int count_all_currencies,
        count(*) filter(where source_currency='USD')::int usd_count,
        coalesce(sum(cashback_amount) filter(where source_currency='USD'),0)::text amount_usd,
        case when coalesce(sum(sum(cashback_amount) filter(where source_currency='USD')) over(),0)=0 then '0'
          else round(coalesce(sum(cashback_amount) filter(where source_currency='USD'),0)
            /sum(sum(cashback_amount) filter(where source_currency='USD')) over()*100,2)::text end share_percent
      from cashback_items group by state order by
        array_position(array['pending','settled_waiting_withdrawal','available','reserved_for_withdrawal','paid','cancelled','reversed'],state)
    `),
    db.execute<Record<string, unknown>>(sql`
      with buckets as (
        select bucket_utc at time zone 'UTC' bucket from generate_series(
          date_trunc(${granularity},${start}::timestamptz at time zone 'UTC'),
          date_trunc(${granularity},(${end}::timestamptz-interval '1 microsecond') at time zone 'UTC'),
          case ${granularity} when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end) bucket_utc
      ), transitions as (
        select created_at event_at,'pending'::text state,cashback_amount from cashback_items where source_currency='USD'
        union all select settled_at,'settled_waiting_withdrawal',cashback_amount from cashback_items where source_currency='USD' and settled_at is not null
        union all select funded_at,'available',cashback_amount from cashback_items where source_currency='USD' and funded_at is not null
        union all select paid_at,'paid',cashback_amount from cashback_items where source_currency='USD' and paid_at is not null
        union all select cancelled_at,'cancelled',cashback_amount from cashback_items where source_currency='USD' and cancelled_at is not null
        union all select reversed_at,'reversed',cashback_amount from cashback_items where source_currency='USD' and reversed_at is not null
      ), totals as (
        select date_trunc(${granularity},event_at at time zone 'UTC') at time zone 'UTC' bucket,state,
          count(*)::int count,coalesce(sum(cashback_amount),0) amount
        from transitions where event_at>=${start}::timestamptz and event_at<${end}::timestamptz group by 1,2
      ) select b.bucket,t.state,t.count,t.amount::text amount_usd,
        case when max(coalesce(t.amount,0)) over()=0 then '0'
          else round(coalesce(t.amount,0)/max(coalesce(t.amount,0)) over()*100,2)::text end scale
      from buckets b left join totals t using(bucket) order by b.bucket,t.state
    `),
    db.execute<Record<string, unknown>>(sql`
      with period_orders as (
        select c.user_id,count(*) filter(where ao.order_status<>'Invalid')::int valid_orders
        from cashback_claims c join affiliate_orders ao on ao.order_id=c.order_id
        where ao.first_seen_at>=${start}::timestamptz and ao.first_seen_at<${end}::timestamptz group by c.user_id
      ) select
        (select count(*)::int from users where created_at<${end}::timestamptz) total_users,
        (select count(*)::int from users where created_at>=${start}::timestamptz and created_at<${end}::timestamptz) new_users,
        (select count(distinct user_id)::int from cashback_claims where claimed_at>=${start}::timestamptz and claimed_at<${end}::timestamptz) claim_users,
        coalesce((select count(*)::int from period_orders where valid_orders>0),0) purchasing_users,
        coalesce((select count(*)::int from period_orders where valid_orders=1),0) one_order_customers,
        coalesce((select count(*)::int from period_orders where valid_orders>1),0) repeat_customers,
        coalesce((select sum(valid_orders)::int from period_orders),0) valid_orders,
        (select count(distinct c.user_id)::int from cashback_items ci join cashback_claims c on c.id=ci.claim_id where ci.state='available') available_cashback_users,
        (select count(distinct user_id)::int from withdrawal_requests where status='paid') paid_withdrawal_users,
        case when coalesce((select count(*) from period_orders where valid_orders>0),0)=0 then null
          else round((select sum(valid_orders)::numeric from period_orders)/(select count(*) from period_orders where valid_orders>0),2)::text end avg_orders_customer,
        case when coalesce((select count(*) from period_orders where valid_orders>0),0)=0 then null
          else round((select count(*)::numeric from period_orders where valid_orders>1)/(select count(*) from period_orders where valid_orders>0)*100,1)::text end repeat_rate,
        (select count(*)::int from cashback_claims where claimed_at>=${start}::timestamptz and claimed_at<${end}::timestamptz) activity_claims,
        (select count(*)::int from cashback_items where settled_at>=${start}::timestamptz and settled_at<${end}::timestamptz) activity_settled_items,
        (select count(*)::int from cashback_items where funded_at>=${start}::timestamptz and funded_at<${end}::timestamptz) activity_funded_items,
        (select count(*)::int from withdrawal_requests where paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz) activity_paid_withdrawals
    `),
    db.execute<Record<string, unknown>>(sql`
      select
        coalesce((select sum(cashback_amount) from cashback_items where state='settled_waiting_withdrawal' and source_currency='USD'),0)::text waiting_usd,
        coalesce((select sum(cashback_amount) from cashback_items where state='available' and source_currency='USD'),0)::text available_usd,
        (select count(*)::int from funding_batches where status='confirmed') confirmed_batches,
        (select count(*)::int from funding_batches where status='draft') draft_batches,
        (select count(*)::int from funding_batches where status='draft' and created_at<now()-interval '7 days') stale_drafts,
        (select min(settled_at) from cashback_items where state='settled_waiting_withdrawal') oldest_waiting_at,
        coalesce((select sum(funded_cashback_total) from funding_batches where status='confirmed' and confirmed_at>=${start}::timestamptz and confirmed_at<${end}::timestamptz and currency='USD'),0)::text funded_usd_period,
        coalesce((select sum(net_received_amount) from funding_batches where status='confirmed' and confirmed_at>=${start}::timestamptz and confirmed_at<${end}::timestamptz and currency='USD'),0)::text operator_attested_net_received_usd
    `),
    db.execute<Record<string, unknown>>(sql`
      with effective_allocations as (
        select a.* from withdrawal_payout_allocations a
        where not exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id)
      ), requested as (
        select count(*)::numeric count,coalesce(sum(requested_amount_usd),0) amount
        from withdrawal_requests where requested_at>=${start}::timestamptz and requested_at<${end}::timestamptz
      ), paid as (
        select count(*)::numeric count,coalesce(sum(requested_amount_usd),0) amount,
          avg(requested_amount_usd) average,percentile_cont(0.5) within group(order by requested_amount_usd) median,
          avg(extract(epoch from (paid_at-requested_at))) duration_seconds
        from withdrawal_requests where paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz and status='paid'
      ), allocation_counts as (
        select count(*)::numeric total,count(*) filter(where state='failed')::numeric failed
        from effective_allocations where created_at>=${start}::timestamptz and created_at<${end}::timestamptz
      ), fees as (
        select coalesce(sum(e.reporting_amount_usd),0) total,
          coalesce(sum(e.reporting_amount_usd) filter(where coalesce(e.related_withdrawal_id,a.withdrawal_request_id) is not null),0) linked_total,
          count(*) filter(where coalesce(e.related_withdrawal_id,a.withdrawal_request_id) is not null)::numeric linked_count,
          count(distinct coalesce(e.related_withdrawal_id,a.withdrawal_request_id))::numeric linked_withdrawals
        from admin_actions_api.business_expenses_safe e
        left join withdrawal_payout_allocations a on a.id=e.related_allocation_id
        where e.status='active' and e.category_code='payout_fees'
          and e.incurred_at>=${start}::timestamptz and e.incurred_at<${end}::timestamptz
      ) select requested.count::int requested_count,requested.amount::text requested_usd,
        (select count(*)::int from withdrawal_requests where status='processing') processing_count,
        coalesce((select sum(requested_amount_usd) from withdrawal_requests where status='processing'),0)::text processing_usd,
        paid.count::int paid_count,paid.amount::text paid_usd,coalesce(paid.average,0)::text average_paid_usd,
        coalesce(paid.median,0)::text median_paid_usd,coalesce(paid.duration_seconds,0)::text average_paid_seconds,
        allocation_counts.failed::int failed_effective_allocations,
        case when allocation_counts.total=0 then null else round(allocation_counts.failed/allocation_counts.total*100,1)::text end failure_rate,
        (select count(*)::int from admin_actions_api.withdrawal_allocation_supersession_safe s
          join withdrawal_payout_allocations a on a.id=s.replacement_allocation_id
          where s.created_at>=${start}::timestamptz and s.created_at<${end}::timestamptz) replacement_count,
        (select count(*)::int from admin_actions_api.withdrawal_action_audit_safe
          where action_type='withdrawal.allocation.retry_failed' and occurred_at>=${start}::timestamptz and occurred_at<${end}::timestamptz and outcome='completed') retry_count,
        case when requested.count=0 then null else round((select count(*)::numeric from admin_actions_api.withdrawal_allocation_supersession_safe s
          join withdrawal_payout_allocations a on a.id=s.replacement_allocation_id
          where s.created_at>=${start}::timestamptz and s.created_at<${end}::timestamptz)/requested.count*100,1)::text end replacement_rate,
        case when allocation_counts.total=0 then null else round((select count(*)::numeric from admin_actions_api.withdrawal_action_audit_safe
          where action_type='withdrawal.allocation.retry_failed' and occurred_at>=${start}::timestamptz and occurred_at<${end}::timestamptz and outcome='completed')/allocation_counts.total*100,1)::text end retry_rate,
        fees.total::text payout_fees,fees.linked_count::int linked_fee_count,
        fees.linked_withdrawals::int linked_fee_withdrawals,
        case when fees.linked_withdrawals=0 then null else round(fees.linked_total/fees.linked_withdrawals,6)::text end average_linked_fee,
        case when paid.amount=0 or fees.linked_total=0 then null else round(fees.linked_total/paid.amount*100,3)::text end fee_percent_paid
      from requested cross join paid cross join allocation_counts cross join fees
    `),
    db.execute<Record<string, unknown>>(sql`
      with effective as (
        select a.* from withdrawal_payout_allocations a
        where a.created_at>=${start}::timestamptz and a.created_at<${end}::timestamptz
          and not exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id)
      ) select method_code_snapshot code,method_display_name_snapshot name,count(*)::int count,
        coalesce(sum(amount_usd),0)::text amount_usd,
        coalesce((select sum(e.reporting_amount_usd) from admin_actions_api.business_expenses_safe e
          where e.status='active' and e.category_code='payout_fees'
            and e.incurred_at>=${start}::timestamptz and e.incurred_at<${end}::timestamptz and e.related_allocation_id in
            (select id from effective x where x.method_code_snapshot=effective.method_code_snapshot)),0)::text linked_fees_usd
      from effective group by method_code_snapshot,method_display_name_snapshot order by amount_usd desc
    `),
    db.execute<Record<string, unknown>>(sql`
      select category_code,category_name,count(*)::int count,sum(reporting_amount_usd)::text amount_usd,
        round(sum(reporting_amount_usd)/nullif(sum(sum(reporting_amount_usd)) over(),0)*100,2)::text share_percent
      from admin_actions_api.business_expenses_safe
      where status='active' and incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz
      group by category_code,category_name order by sum(reporting_amount_usd) desc,category_name
    `),
    db.execute<Record<string, unknown>>(sql`
      (select 'type'::text dimension,expense_type key,expense_type label,count(*)::int count,sum(reporting_amount_usd)::text amount_usd
        from admin_actions_api.business_expenses_safe where status='active' and incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz
        group by expense_type)
      union all
      (select 'vendor'::text,lower(coalesce(nullif(vendor,''),expense_name)) key,coalesce(nullif(vendor,''),expense_name) label,
        count(*)::int,sum(reporting_amount_usd)::text
        from admin_actions_api.business_expenses_safe where status='active' and incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz
        group by lower(coalesce(nullif(vendor,''),expense_name)),coalesce(nullif(vendor,''),expense_name)
        order by sum(reporting_amount_usd) desc limit 8)
    `),
    db.execute<Record<string, unknown>>(sql`
      with buckets as (
        select bucket_utc at time zone 'UTC' bucket from generate_series(
          date_trunc(${granularity},${start}::timestamptz at time zone 'UTC'),
          date_trunc(${granularity},(${end}::timestamptz-interval '1 microsecond') at time zone 'UTC'),
          case ${granularity} when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end) bucket_utc
      ), totals as (
        select date_trunc(${granularity},incurred_at at time zone 'UTC') at time zone 'UTC' bucket,sum(reporting_amount_usd) amount
        from admin_actions_api.business_expenses_safe where status='active'
          and incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz group by 1
      ) select b.bucket,coalesce(t.amount,0)::text amount_usd,
        case when max(coalesce(t.amount,0)) over()=0 then '0' else round(coalesce(t.amount,0)/max(coalesce(t.amount,0)) over()*100,2)::text end scale
      from buckets b left join totals t using(bucket) order by b.bucket
    `),
    db.execute<Record<string, unknown>>(sql`
      with current_values as (
        select
          coalesce((select sum(source_commission-cashback_amount) from cashback_items where settled_at>=${start}::timestamptz and settled_at<${end}::timestamptz and source_currency='USD' and state not in ('cancelled','reversed')),0) margin,
          coalesce((select sum(reporting_amount_usd) from admin_actions_api.business_expenses_safe where incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz and status='active'),0) expenses,
          coalesce((select sum(reporting_amount_usd) from admin_actions_api.business_expenses_safe where incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz and status='active' and category_code='marketing'),0) marketing,
          (select count(*)::numeric from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz) orders,
          (select count(*)::numeric from affiliate_orders where first_seen_at>=${start}::timestamptz and first_seen_at<${end}::timestamptz and order_status='Invalid') invalid_orders
      ) select warning from current_values c cross join lateral (values
        (case when c.margin-c.expenses<0 then 'USD settled gross share less recorded expenses is negative for this period.' end),
        (case when c.marketing=0 then 'No marketing expense data is recorded for this period.' end),
        (case when c.orders>0 and c.invalid_orders/c.orders>=0.2 then 'Invalid-order rate is at least 20% for this period.' end)
      ) w(warning) where warning is not null
    `),
  ])

  const s = summary.rows[0] ?? {}
  const customer = customers.rows[0] ?? {}
  const fund = funding.rows[0] ?? {}
  const withdrawal = withdrawals.rows[0] ?? {}
  const comparisonAvailable = period.previousStart !== null
  const change = (value: unknown) => comparisonAvailable ? nullableDecimal(value) : null
  const paidUsd = decimal(withdrawal.paid_usd)
  const payoutFees = decimal(withdrawal.payout_fees)
  return {
    period,
    accountingBasis: {
      reportingCurrency: 'USD' as const,
      commission: 'settled_cashback_snapshot' as const,
      expense: 'incurred_active_manual_ledger' as const,
      realizedAffiliateCashAvailable: false,
      realizedCashMessage: 'Realized cash profit unavailable from current source data.',
    },
    kpis: {
      observedCommission: metric(s.c_observed, s.p_observed, null),
      settledCommission: { ...metric(s.c_settled, s.p_settled, s.settled_change), changePercent: change(s.settled_change) },
      customerCashback: { ...metric(s.c_cashback, s.p_cashback, s.cashback_change), changePercent: change(s.cashback_change) },
      grossMargin: { ...metric(s.c_margin, s.p_margin, s.margin_change), changePercent: change(s.margin_change) },
      operatingExpenses: { ...metric(s.c_expenses, s.p_expenses, s.expenses_change), changePercent: change(s.expenses_change) },
      estimatedNetProfit: { ...metric(s.c_profit, s.p_profit, s.profit_change), changePercent: change(s.profit_change) },
      marketingExpenses: metric(s.c_marketing, s.p_marketing, null),
      profitAfterMarketing: metric(s.c_after_marketing, s.p_after_marketing, null),
      orders: { value: count(s.c_orders), previous: count(s.p_orders), changePercent: change(s.orders_change) },
      newUsers: { value: count(s.c_new_users), previous: count(s.p_new_users), changePercent: change(s.new_users_change) },
      purchasingUsers: count(s.c_purchasing), claims: count(s.c_claims),
      averageCommissionPerOrder: nullableDecimal(s.avg_commission_order),
      averageCashbackPerOrder: nullableDecimal(s.avg_cashback_order),
      averageMarginPerOrder: nullableDecimal(s.avg_margin_order),
      validOrders:count(s.valid_orders),invalidOrders:count(s.invalid_orders),settledOrders:count(s.settled_orders),invalidOrderRatePercent:nullableDecimal(s.invalid_order_rate),
    },
    marketing: {
      spendUsd: decimal(s.c_marketing), newUsers: count(s.c_new_users), purchasingUsers: count(s.c_purchasing),
      blendedNewUserCacUsd: nullableDecimal(s.new_user_cac), blendedPurchasingUserCacUsd: nullableDecimal(s.purchasing_user_cac),
      blendedRoas: nullableDecimal(s.blended_roas), profitAfterMarketingUsd: decimal(s.c_after_marketing),
      attribution: 'blended_no_campaign_attribution' as const,
    },
    revenueSeries: series.rows.map(row => ({
      bucket: iso(row.bucket), commissionUsd: decimal(row.commission), cashbackUsd: decimal(row.cashback),
      grossMarginUsd: decimal(row.margin), expensesUsd: decimal(row.expenses), estimatedProfitUsd: decimal(row.profit),
      commissionScale: decimal(row.commission_scale), marginScale: decimal(row.margin_scale), profitScale: decimal(row.profit_scale),
    })),
    growthSeries: growth.rows.map(row => ({ bucket: iso(row.bucket), orders: count(row.orders), validOrders: count(row.valid_orders), invalidOrders: count(row.invalid_orders), settledOrders: count(row.settled_orders), newUsers: count(row.new_users) })),
    liability: liability.rows.map(row => ({ state: String(row.state), countAllCurrencies: count(row.count_all_currencies), usdCount: count(row.usd_count), amountUsd: decimal(row.amount_usd), sharePercent:decimal(row.share_percent) })),
    cashbackActivity: cashbackActivity.rows.map(row => ({ bucket:iso(row.bucket),state:row.state==null?null:String(row.state),count:row.count==null?0:count(row.count),amountUsd:decimal(row.amount_usd),scale:decimal(row.scale) })),
    customers: {
      totalUsers: count(customer.total_users), newUsers: count(customer.new_users), usersWithClaims: count(customer.claim_users),
      purchasingUsers: count(customer.purchasing_users), oneOrderCustomers: count(customer.one_order_customers), repeatCustomers: count(customer.repeat_customers),
      validOrders: count(customer.valid_orders), availableCashbackUsers: count(customer.available_cashback_users), paidWithdrawalUsers: count(customer.paid_withdrawal_users),
      averageOrdersPerPurchasingCustomer: nullableDecimal(customer.avg_orders_customer), repeatPurchaseRatePercent: nullableDecimal(customer.repeat_rate),
      activityFunnel: [
        { key:'new_users', label:'New users', count:count(customer.new_users) },
        { key:'claims', label:'Claims submitted', count:count(customer.activity_claims) },
        { key:'valid_orders', label:'Valid tracked orders', count:count(customer.valid_orders) },
        { key:'settled_items', label:'Cashback items settled', count:count(customer.activity_settled_items) },
        { key:'funded_items', label:'Cashback items made available', count:count(customer.activity_funded_items) },
        { key:'paid_withdrawals', label:'Paid withdrawals', count:count(customer.activity_paid_withdrawals) },
      ],
    },
    funding: {
      waitingUsd: decimal(fund.waiting_usd), availableUsd: decimal(fund.available_usd), confirmedBatches: count(fund.confirmed_batches),
      draftBatches: count(fund.draft_batches), staleDrafts: count(fund.stale_drafts), oldestWaitingAt: iso(fund.oldest_waiting_at),
      fundedUsdPeriod: decimal(fund.funded_usd_period), operatorAttestedNetReceivedUsd: decimal(fund.operator_attested_net_received_usd),
      receiptMeaning: 'Operator-attested funding receipt; not independent proof of gross affiliate cash received.' as const,
    },
    withdrawals: {
      requestedCount: count(withdrawal.requested_count), requestedUsd: decimal(withdrawal.requested_usd),
      processingCount: count(withdrawal.processing_count), processingUsd: decimal(withdrawal.processing_usd),
      paidCount: count(withdrawal.paid_count), paidUsd, averagePaidUsd: decimal(withdrawal.average_paid_usd), medianPaidUsd: decimal(withdrawal.median_paid_usd),
      averageRequestToPaidSeconds: decimal(withdrawal.average_paid_seconds), failedEffectiveAllocations: count(withdrawal.failed_effective_allocations),
      failureRatePercent: nullableDecimal(withdrawal.failure_rate), replacementCount: count(withdrawal.replacement_count), retryCount: count(withdrawal.retry_count),
      replacementRatePercent:nullableDecimal(withdrawal.replacement_rate),retryRatePercent:nullableDecimal(withdrawal.retry_rate),
      payoutFeesUsd: payoutFees, linkedFeeCount: count(withdrawal.linked_fee_count),
      averageFeePerPaidWithdrawalUsd: nullableDecimal(withdrawal.average_linked_fee),
      feePercentOfPaidVolume: nullableDecimal(withdrawal.fee_percent_paid),
      methods: methods.rows.map(row => ({ code:String(row.code), name:String(row.name), count:count(row.count), amountUsd:decimal(row.amount_usd), linkedFeesUsd:decimal(row.linked_fees_usd) })),
    },
    expenses: {
      totalUsd: decimal(s.c_expenses), byCategory: expenses.rows.map(row => ({ code:String(row.category_code), name:String(row.category_name), count:count(row.count), amountUsd:decimal(row.amount_usd), sharePercent:nullableDecimal(row.share_percent) })),
      byType: expenseDimensions.rows.filter(row=>row.dimension==='type').map(row=>({type:String(row.key),count:count(row.count),amountUsd:decimal(row.amount_usd)})),
      topVendors: expenseDimensions.rows.filter(row=>row.dimension==='vendor').map(row=>({name:String(row.label),count:count(row.count),amountUsd:decimal(row.amount_usd)})),
      trend: expenseTrend.rows.map(row => ({ bucket:iso(row.bucket), amountUsd:decimal(row.amount_usd), scale:decimal(row.scale) })),
    },
    warnings: warnings.rows.map(row => String(row.warning)),
  }
}

export interface ExpenseListInput {
  page: number
  limit: number
  start?: string
  end?: string
  category?: string
  expenseType?: string
  status?: string
  search?: string
  campaign?: string
}

export async function listExpenses(input: ExpenseListInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const offset = (input.page - 1) * input.limit
  const start = input.start ?? '1970-01-01T00:00:00.000Z'
  const end = input.end ?? '9999-12-31T00:00:00.000Z'
  const category = input.category ?? ''
  const type = input.expenseType ?? ''
  const status = input.status ?? ''
  const search = input.search?.trim() ?? ''
  const pattern = `%${search}%`
  const campaign = input.campaign?.trim() ?? ''
  const campaignPattern = `%${campaign}%`
  const where = sql`incurred_at>=${start}::timestamptz and incurred_at<${end}::timestamptz
    and (${category}='' or category_code=${category}) and (${type}='' or expense_type=${type})
    and (${status}='' or status=${status})
    and (${search}='' or expense_name ilike ${pattern} or coalesce(vendor,'') ilike ${pattern})
    and (${campaign}='' or coalesce(campaign_name,'') ilike ${campaignPattern})`
  const [total, rows] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`select count(*)::int total from admin_actions_api.business_expenses_safe where ${where}`),
    db.execute<Record<string, unknown>>(sql`
      select id,expense_name,category_id,category_code,category_name,amount::text,currency,
        reporting_amount_usd::text,exchange_rate_to_usd::text,conversion_date,conversion_source_note,
        incurred_at,service_period_start,service_period_end,expense_type,recurrence_type,vendor,
        campaign_name,marketing_channel,related_withdrawal_id,related_allocation_id,notes,status,
        created_at,created_by_email,creation_reason,request_id,voided_at,voided_by_email,void_reason,supersedes_expense_id
      from admin_actions_api.business_expenses_safe where ${where}
      order by incurred_at desc,id desc limit ${input.limit} offset ${offset}
    `),
  ])
  return {
    page:input.page,limit:input.limit,total:count(total.rows[0]?.total ?? 0),
    items:rows.rows.map(row => ({
      id:count(row.id),expenseName:String(row.expense_name),categoryId:count(row.category_id),categoryCode:String(row.category_code),categoryName:String(row.category_name),
      amount:decimal(row.amount),currency:String(row.currency),reportingAmountUsd:decimal(row.reporting_amount_usd),exchangeRateToUsd:nullableDecimal(row.exchange_rate_to_usd),
      conversionDate:textOrNull(row.conversion_date),conversionSourceNote:textOrNull(row.conversion_source_note),incurredAt:iso(row.incurred_at),
      servicePeriodStart:textOrNull(row.service_period_start),servicePeriodEnd:textOrNull(row.service_period_end),expenseType:String(row.expense_type),recurrenceType:String(row.recurrence_type),
      vendor:textOrNull(row.vendor),campaignName:textOrNull(row.campaign_name),marketingChannel:textOrNull(row.marketing_channel),relatedWithdrawalId:row.related_withdrawal_id==null?null:count(row.related_withdrawal_id),
      relatedAllocationId:row.related_allocation_id==null?null:count(row.related_allocation_id),notes:textOrNull(row.notes),status:String(row.status),createdAt:iso(row.created_at),
      createdBy:row.created_by_email==null?'Authenticated finance admin':String(row.created_by_email),creationReason:String(row.creation_reason),requestId:String(row.request_id),
      voidedAt:iso(row.voided_at),voidedBy:textOrNull(row.voided_by_email),voidReason:textOrNull(row.void_reason),supersedesExpenseId:row.supersedes_expense_id==null?null:count(row.supersedes_expense_id),
    })),
  }
}

export async function listExpenseCategories(env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select id,code,display_name,enabled,created_at,updated_at
    from admin_actions_api.expense_categories_safe order by enabled desc,display_name,id
  `)
  return { items: result.rows.map(row => ({ id:count(row.id),code:String(row.code),displayName:String(row.display_name),enabled:bool(row.enabled),createdAt:iso(row.created_at),updatedAt:iso(row.updated_at) })) }
}
