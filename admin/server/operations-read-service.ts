import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import type { AdminReadEnv } from './read-service'
import { deriveOperationsHealth, type OperationsFacts } from './operations-health'

function numberValue(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0)
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Invalid operational count.')
  return parsed
}

function timestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error('Invalid operational timestamp.')
  return date.toISOString()
}

export async function getOperationsOverview(env: AdminReadEnv) {
  const db = createDatabase(env)
  const [jobs, orders, notifications, funding, withdrawals, conflicts] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      with recent as materialized (select run_id,job_type,started_at,completed_at from operations_api.scheduled_job_runs
          where completed_at>=now()-interval '24 hours'),
      overlap_count as (select count(*)::int as count from recent a join recent b
          on a.run_id<b.run_id and a.job_type=b.job_type and a.started_at<b.completed_at and b.started_at<a.completed_at),
      latest as (select distinct on (job_type) job_type,status,completed_at,duration_ms,error_category,
          orders_fetched,orders_upserted,cashback_items_created,cashback_items_settled,
          cashback_items_cancelled,cashback_items_reversed
        from operations_api.scheduled_job_runs order by job_type,completed_at desc),
      successful as (select job_type,max(completed_at) as last_success_at from operations_api.scheduled_job_runs
        where status='succeeded' group by job_type)
      select l.*,s.last_success_at,(select count from overlap_count) as overlapping_runs_24h
        from latest l left join successful s using(job_type)
    `),
    db.execute<Record<string, unknown>>(sql`
      select
        (select count(*)::int from affiliate_orders ao
          where ao.last_synced_at < now()-interval '24 hours'
            and exists(select 1 from cashback_claims c where c.order_id=ao.order_id and
              (c.status='pending' or exists(select 1 from cashback_items ci where ci.claim_id=c.id and ci.state='pending')))) as stale_orders,
        (select count(*)::int from order_reconciliation_api.order_financial_reconciliation_conflicts_safe
          where review_status in ('open','acknowledged')) as needs_review,
        (select count(*)::int from admin_actions_api.order_resync_action_safe
          where completed_at>=now()-interval '24 hours') as manual_resyncs_24h
    `),
    db.execute<Record<string, unknown>>(sql`
      select count(*) filter(where n.status='pending')::int as pending,
        count(*) filter(where n.status='sending')::int as sending,
        count(*) filter(where n.status='failed')::int as failed,
        count(*) filter(where n.status='failed' and a.notification_id is null)::int as unacknowledged_failed,
        min(n.created_at) filter(where n.status in ('pending','sending') or (n.status='failed' and a.notification_id is null)) as oldest_unresolved
      from customer_notification_outbox n
      left join admin_actions_api.notification_acknowledgements_safe a on a.notification_id=n.id
    `),
    db.execute<Record<string, unknown>>(sql`
      select
        (select count(*)::int from cashback_items where state='settled_waiting_withdrawal') as eligible_items,
        (select count(*)::int from funding_batches where status='draft' and created_at < now()-interval '7 days') as stale_drafts,
        (select count(*)::int from funding_batches b where b.status='draft' and exists(
          select 1 from funding_batch_items f join order_reconciliation_api.order_financial_reconciliation_conflicts_safe c
            on c.cashback_item_id=f.cashback_item_id and c.review_status in ('open','acknowledged')
          where f.funding_batch_id=b.id)) as blocked_drafts,
        (select min(updated_at) from cashback_items where state='settled_waiting_withdrawal') as oldest_waiting
    `),
    db.execute<Record<string, unknown>>(sql`
      select
        (select count(*)::int from withdrawal_requests where status='requested') as requested,
        (select count(*)::int from withdrawal_requests where status='processing') as processing,
        (select min(requested_at) from withdrawal_requests where status='requested') as oldest_requested,
        (select min(processing_at) from withdrawal_requests where status='processing') as oldest_processing,
        (select count(*)::int from withdrawal_payout_allocations a where a.state='failed'
          and not exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=a.id)) as failed_effective,
        (select count(*)::int from admin_actions_api.withdrawal_allocation_replacement_requests where status='pending_customer' and expires_at>now()) as active_replacements
    `),
    db.execute<Record<string, unknown>>(sql`
      select count(*) filter(where review_status='open')::int as open,
        count(*) filter(where review_status='acknowledged')::int as acknowledged,
        min(first_detected_at) filter(where review_status='open') as oldest_open,
        count(*) filter(where first_detected_at>=now()-interval '24 hours')::int as recent
      from order_reconciliation_api.order_financial_reconciliation_conflicts_safe
    `),
  ])
  const jobTypes = new Set(['payment_discovery','lifecycle','invalid'])
  const jobRows = jobs.rows.map(row => {
    const jobType = String(row.job_type)
    if (!jobTypes.has(jobType)) throw new Error('Unexpected operational job type.')
    return { jobType, status: String(row.status), completedAt: timestamp(row.completed_at) ?? '', lastSuccessAt:timestamp(row.last_success_at),
      durationMs: numberValue(row.duration_ms), errorCategory: row.error_category == null ? null : String(row.error_category),
      resultCounts: { ordersFetched:numberValue(row.orders_fetched),ordersUpserted:numberValue(row.orders_upserted),
        cashbackCreated:numberValue(row.cashback_items_created),cashbackSettled:numberValue(row.cashback_items_settled),
        cashbackCancelled:numberValue(row.cashback_items_cancelled),cashbackReversed:numberValue(row.cashback_items_reversed) } }
  })
  const failed = await db.execute<Record<string, unknown>>(sql`
    select count(*)::int as count from operations_api.scheduled_job_runs
    where status='failed' and completed_at>=now()-interval '1 hour'
  `)
  const o = orders.rows[0] ?? {}, n = notifications.rows[0] ?? {}, f = funding.rows[0] ?? {}, w = withdrawals.rows[0] ?? {}, c = conflicts.rows[0] ?? {}
  const facts: OperationsFacts = {
    jobs: jobRows,
    recentJobFailures: numberValue(failed.rows[0]?.count),
    overlappingRuns24h: numberValue(jobs.rows[0]?.overlapping_runs_24h),
    providerStaleOrders: numberValue(o.stale_orders), ordersNeedingReview: numberValue(o.needs_review), manuallyResyncedOrders24h:numberValue(o.manual_resyncs_24h),
    notifications: { pending:numberValue(n.pending), sending:numberValue(n.sending), failed:numberValue(n.failed), unacknowledgedFailed:numberValue(n.unacknowledged_failed), oldestUnresolvedAt:timestamp(n.oldest_unresolved) },
    funding: { eligibleItems:numberValue(f.eligible_items), staleDrafts:numberValue(f.stale_drafts), blockedDrafts:numberValue(f.blocked_drafts), oldestWaitingAt:timestamp(f.oldest_waiting) },
    withdrawals: { requested:numberValue(w.requested), processing:numberValue(w.processing), oldestRequestedAt:timestamp(w.oldest_requested), oldestProcessingAt:timestamp(w.oldest_processing), failedEffectiveAllocations:numberValue(w.failed_effective), activeReplacementRequests:numberValue(w.active_replacements) },
    conflicts: { open:numberValue(c.open), acknowledged:numberValue(c.acknowledged), oldestOpenAt:timestamp(c.oldest_open), recent:numberValue(c.recent) },
  }
  return deriveOperationsHealth(facts)
}
