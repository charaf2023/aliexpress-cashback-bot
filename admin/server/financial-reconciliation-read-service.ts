import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import { normalizeExactDecimalResult } from '../../src/cashback/balance'
import type { AdminReadEnv } from './read-service'
import { maskIdentifier } from './read-service'
import type { FinancialReconciliationPageInput } from './financial-reconciliation-query'

export interface FinancialReconciliationReadEnv extends AdminReadEnv {
  FINANCIAL_RECONCILIATION_STALE_HOURS?: string
}

function count(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  throw new Error('Database count result is invalid.')
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Database boolean result is invalid.')
  return value
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error('Database timestamp is invalid.')
  return date.toISOString()
}

function decimal(value: unknown): string | null {
  return value === null || value === undefined ? null : normalizeExactDecimalResult(value, '0')
}

function staleHours(env: FinancialReconciliationReadEnv): number {
  const value = env.FINANCIAL_RECONCILIATION_STALE_HOURS ?? '72'
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 24 * 365
    ? Number(value) : 72
}

function mapConflict(row: Record<string, unknown>, thresholdHours: number) {
  const firstDetectedAt = iso(row.first_detected_at)
  return {
    id: count(row.id),
    claimId: count(row.claim_id),
    parentOrderId: String(row.parent_order_id),
    subOrderId: String(row.sub_order_id),
    cashbackItemId: count(row.cashback_item_id),
    customerId: count(row.customer_id),
    customer: maskIdentifier(String(row.telegram_user_id)),
    conflictType: String(row.conflict_type),
    providerStatus: String(row.provider_status),
    cashbackState: String(row.cashback_state),
    committedCashbackAmount: decimal(row.committed_cashback_amount),
    committedCurrency: row.committed_currency === null ? null : String(row.committed_currency),
    committedSourceCommission: decimal(row.committed_source_commission),
    providerSourceCommission: decimal(row.provider_source_commission),
    providerCashbackEquivalent: decimal(row.provider_cashback_equivalent),
    providerCurrency: row.provider_currency === null ? null : String(row.provider_currency),
    cashbackDifference: decimal(row.cashback_difference),
    amountsComparable: bool(row.amounts_comparable),
    firstDetectionSource: String(row.first_detection_source),
    lastDetectionSource: String(row.last_detection_source),
    reviewStatus: String(row.review_status),
    firstDetectedAt,
    lastObservedAt: iso(row.last_observed_at),
    acknowledgedAt: iso(row.acknowledged_at),
    acknowledgedBy: row.acknowledged_by_email === null ? null : String(row.acknowledged_by_email),
    acknowledgementNote: row.acknowledgement_note === null ? null : String(row.acknowledgement_note),
    resolvedExternalAt: iso(row.resolved_external_at),
    resolvedExternalBy: row.resolved_external_by_email === null ? null : String(row.resolved_external_by_email),
    resolutionNote: row.resolution_note === null ? null : String(row.resolution_note),
    stale: row.review_status !== 'resolved_external' && firstDetectedAt !== null
      && Date.now() - new Date(firstDetectedAt).getTime() >= thresholdHours * 3_600_000,
    staleThresholdHours: thresholdHours,
    noCustomerBalanceChange: true,
  }
}

export async function listFinancialReconciliationConflicts(
  input: FinancialReconciliationPageInput,
  env: FinancialReconciliationReadEnv,
) {
  const db = createDatabase(env)
  const status = input.reviewStatus ?? ''
  const type = input.conflictType ?? ''
  const cashbackState = input.cashbackState ?? ''
  const providerStatus = input.providerStatus ?? ''
  const source = input.detectionSource ?? ''
  const ageHours = input.ageHours ?? 0
  const userId = input.userId ?? 0
  const orderId = input.orderId ?? ''
  const where = sql`
    (${status === ''} or c.review_status=${status})
    and (${type === ''} or c.conflict_type=${type})
    and (${cashbackState === ''} or c.cashback_state=${cashbackState})
    and (${providerStatus === ''} or c.provider_status=${providerStatus})
    and (${source === ''} or c.last_detection_source=${source})
    and (${input.ageHours === undefined} or c.first_detected_at <= now() - (${ageHours}::text || ' hours')::interval)
    and (${input.userId === undefined} or c.customer_id=${userId})
    and (${orderId === ''} or c.parent_order_id=${orderId} or c.sub_order_id=${orderId})
  `
  const totalResult = await db.execute<Record<string, unknown>>(sql`
    select count(*)::int as total
    from order_reconciliation_api.order_financial_reconciliation_conflicts_safe c
    where ${where}
  `)
  const result = await db.execute<Record<string, unknown>>(sql`
    select c.*,u.telegram_user_id
    from order_reconciliation_api.order_financial_reconciliation_conflicts_safe c
    inner join users u on u.id=c.customer_id
    where ${where}
    order by c.first_detected_at asc,c.id asc
    limit ${input.limit} offset ${(input.page - 1) * input.limit}
  `)
  const metrics = await db.execute<Record<string, unknown>>(sql`
    select
      count(*) filter(where review_status='open')::int as open_count,
      min(first_detected_at) filter(where review_status='open') as oldest_open_at,
      count(*) filter(where first_detected_at >= now()-interval '24 hours')::int as detected_last_24_hours
    from order_reconciliation_api.order_financial_reconciliation_conflicts_safe
  `)
  const threshold = staleHours(env)
  return {
    items: result.rows.map((row) => mapConflict(row, threshold)),
    page: input.page,
    limit: input.limit,
    total: count(totalResult.rows[0]?.total ?? 0),
    metrics: {
      openCount: count(metrics.rows[0]?.open_count ?? 0),
      oldestOpenAt: iso(metrics.rows[0]?.oldest_open_at),
      detectedLast24Hours: count(metrics.rows[0]?.detected_last_24_hours ?? 0),
      staleThresholdHours: threshold,
    },
  }
}

export async function getFinancialReconciliationConflict(
  conflictId: number,
  env: FinancialReconciliationReadEnv,
) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select c.*,u.telegram_user_id
    from order_reconciliation_api.order_financial_reconciliation_conflicts_safe c
    inner join users u on u.id=c.customer_id
    where c.id=${conflictId} limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  const funding = await db.execute<Record<string, unknown>>(sql`
    select fb.id,fb.status,fb.currency,fbi.cashback_amount::text,fbi.created_at
    from funding_batch_items fbi inner join funding_batches fb on fb.id=fbi.funding_batch_id
    where fbi.cashback_item_id=${row.cashback_item_id}
    order by fbi.id desc limit 10
  `)
  const withdrawals = await db.execute<Record<string, unknown>>(sql`
    select wr.id,wr.status,wri.cashback_amount_usd::text,wr.requested_at,wr.paid_at
    from withdrawal_request_items wri inner join withdrawal_requests wr on wr.id=wri.withdrawal_request_id
    where wri.cashback_item_id=${row.cashback_item_id}
    order by wri.id desc limit 10
  `)
  const reviews = await db.execute<Record<string, unknown>>(sql`
    select review_action,previous_status,resulting_status,actor_email,actor_role,
      request_id,reason,reviewed_at
    from order_reconciliation_api.order_financial_reconciliation_reviews_safe
    where conflict_id=${conflictId}
    order by reviewed_at desc,request_id desc limit 50
  `)
  const audit = await db.execute<Record<string, unknown>>(sql`
    select actor_email,actor_role,action_type,request_id,reason,outcome,
      before_state,after_state,error_category,occurred_at
    from order_reconciliation_api.order_financial_reconciliation_audit_safe
    where conflict_reference=${String(conflictId)}
    order by occurred_at desc,request_id desc limit 100
  `)
  return {
    ...mapConflict(row, staleHours(env)),
    funding: funding.rows.map((entry) => ({
      batchId: count(entry.id), status: String(entry.status), currency: String(entry.currency),
      amount: decimal(entry.cashback_amount), includedAt: iso(entry.created_at),
    })),
    withdrawals: withdrawals.rows.map((entry) => ({
      withdrawalId: count(entry.id), status: String(entry.status),
      amountUsd: decimal(entry.cashback_amount_usd), requestedAt: iso(entry.requested_at), paidAt: iso(entry.paid_at),
    })),
    reviews: reviews.rows.map((entry) => ({
      action: String(entry.review_action), previousStatus: String(entry.previous_status),
      resultingStatus: String(entry.resulting_status),
      actor: entry.actor_email === null ? 'Authenticated finance admin' : String(entry.actor_email),
      actorRole: String(entry.actor_role), requestId: String(entry.request_id),
      reason: String(entry.reason), reviewedAt: iso(entry.reviewed_at),
    })),
    audit: audit.rows.map((entry) => ({
      actor: entry.actor_email === null ? 'System reconciliation' : String(entry.actor_email),
      actorRole: String(entry.actor_role), actionType: String(entry.action_type),
      requestId: String(entry.request_id), reason: String(entry.reason), outcome: String(entry.outcome),
      beforeState: entry.before_state === null ? null : String(entry.before_state),
      afterState: entry.after_state === null ? null : String(entry.after_state),
      errorCategory: entry.error_category === null ? null : String(entry.error_category),
      occurredAt: iso(entry.occurred_at),
    })),
  }
}

export async function listActiveFinancialReconciliationConflictsForOrder(
  parentOrderId: string,
  env: FinancialReconciliationReadEnv,
) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select id,conflict_type,review_status,first_detected_at,last_observed_at
    from order_reconciliation_api.order_financial_reconciliation_conflicts_safe
    where parent_order_id=${parentOrderId} and review_status in ('open','acknowledged')
    order by first_detected_at asc,id asc
  `)
  return result.rows.map((row) => ({
    id: count(row.id), conflictType: String(row.conflict_type), reviewStatus: String(row.review_status),
    firstDetectedAt: iso(row.first_detected_at), lastObservedAt: iso(row.last_observed_at),
  }))
}
