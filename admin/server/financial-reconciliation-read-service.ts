import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import { normalizeExactDecimalResult } from '../../src/cashback/balance'
import type { AdminReadEnv } from './read-service'
import type { FinancialReconciliationPageInput } from './financial-reconciliation-query'

export interface FinancialReconciliationReadEnv extends AdminReadEnv {
  FINANCIAL_RECONCILIATION_STALE_HOURS?: string
}

function count(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  throw new Error('Database count result is invalid.')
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

function optionalId(value:unknown):number|null{return value==null?null:count(value)}
function optionalText(value:unknown):string|null{return value==null?null:String(value)}
function mapConflict(row:Record<string,unknown>,thresholdHours:number,includeOperationalReferences=false){
  const firstDetectedAt=iso(row.first_detected_at),status=String(row.status)
  return {id:count(row.id),findingCode:String(row.finding_code),category:String(row.category),severity:String(row.severity),
    entityType:String(row.entity_type),maskedReference:String(row.masked_reference),status,
    resolutionKind:optionalText(row.resolution_kind),firstDetectedAt,lastObservedAt:iso(row.last_observed_at),resolvedAt:iso(row.resolved_at),
    expectedAmount:decimal(row.expected_amount),observedAmount:decimal(row.observed_amount),differenceAmount:decimal(row.difference_amount),
    currency:optionalText(row.currency),detectionSource:String(row.detection_source),explanation:String(row.explanation),
    expectedInvariant:String(row.expected_invariant),observedState:String(row.observed_state),recommendedAction:String(row.recommended_action),
    parentOrderId:includeOperationalReferences?optionalText(row.parent_order_id):null,
    subOrderId:includeOperationalReferences?optionalText(row.sub_order_id):null,
    cashbackItemId:includeOperationalReferences?optionalId(row.cashback_item_id):null,
    fundingBatchId:includeOperationalReferences?optionalId(row.funding_batch_id):null,
    fundingMappingId:includeOperationalReferences?optionalId(row.funding_mapping_id):null,
    withdrawalRequestId:includeOperationalReferences?optionalId(row.withdrawal_request_id):null,
    payoutAllocationId:includeOperationalReferences?optionalId(row.payout_allocation_id):null,
    stale:status!=='resolved'&&firstDetectedAt!==null&&Date.now()-new Date(firstDetectedAt).getTime()>=thresholdHours*3_600_000,
    staleThresholdHours:thresholdHours,noCustomerBalanceChange:true}
}

export async function listFinancialReconciliationConflicts(
  input: FinancialReconciliationPageInput,
  env: FinancialReconciliationReadEnv,
) {
  const db = createDatabase(env)
  const status=input.status??'',resolution=input.resolutionKind??'',severity=input.severity??'',category=input.category??''
  const entityType=input.entityType??'',currency=input.currency??'',detectedHours=input.detectedHours??0
  const where = sql`
    (${status===''} or c.status=${status}) and (${resolution===''} or c.resolution_kind=${resolution})
    and (${severity===''} or c.severity=${severity}) and (${category===''} or c.category=${category})
    and (${entityType===''} or c.entity_type=${entityType}) and (${currency===''} or c.currency=${currency})
    and (${input.detectedHours===undefined} or c.first_detected_at>=now()-(${detectedHours}::text||' hours')::interval)
  `
  const totalResult = await db.execute<Record<string, unknown>>(sql`
    select count(*)::int as total
    from order_reconciliation_api.financial_reconciliation_findings_safe c
    where ${where}
  `)
  const result = await db.execute<Record<string, unknown>>(sql`
    select c.* from order_reconciliation_api.financial_reconciliation_findings_safe c
    where ${where}
    order by c.first_detected_at asc,c.id asc
    limit ${input.limit} offset ${(input.page - 1) * input.limit}
  `)
  const metrics = await db.execute<Record<string, unknown>>(sql`
    select
      count(*) filter(where status in ('open','acknowledged') and severity='critical')::int open_critical,
      count(*) filter(where status in ('open','acknowledged') and severity='warning')::int open_warnings,
      count(*) filter(where first_detected_at>=now()-interval '24 hours')::int newly_detected,
      count(*) filter(where status='resolved' and resolved_at>=now()-interval '7 days')::int resolved_recently,
      min(first_detected_at) filter(where status in ('open','acknowledged') and severity='critical') oldest_unresolved_critical
    from order_reconciliation_api.financial_reconciliation_findings_safe
  `)
  const threshold = staleHours(env)
  return {
    items: result.rows.map((row) => mapConflict(row, threshold)),
    page: input.page,
    limit: input.limit,
    total: count(totalResult.rows[0]?.total ?? 0),
    metrics: {
      openCritical:count(metrics.rows[0]?.open_critical??0),openWarnings:count(metrics.rows[0]?.open_warnings??0),
      newlyDetected:count(metrics.rows[0]?.newly_detected??0),resolvedRecently:count(metrics.rows[0]?.resolved_recently??0),
      oldestUnresolvedCritical:iso(metrics.rows[0]?.oldest_unresolved_critical),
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
    select c.* from order_reconciliation_api.financial_reconciliation_findings_safe c
    where c.id=${conflictId} limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  const funding = await db.execute<Record<string, unknown>>(sql`
    select fb.id,fb.status,fb.currency,fbi.cashback_amount::text,fbi.created_at
    from funding_batch_items fbi inner join funding_batches fb on fb.id=fbi.funding_batch_id
    where (${row.cashback_item_id}::integer is not null and fbi.cashback_item_id=${row.cashback_item_id}::integer)
       or (${row.funding_batch_id}::integer is not null and fb.id=${row.funding_batch_id}::integer)
    order by fbi.id desc limit 10
  `)
  const withdrawals = await db.execute<Record<string, unknown>>(sql`
    select wr.id,wr.status,wri.cashback_amount_usd::text,wr.requested_at,wr.paid_at
    from withdrawal_request_items wri inner join withdrawal_requests wr on wr.id=wri.withdrawal_request_id
    where (${row.cashback_item_id}::integer is not null and wri.cashback_item_id=${row.cashback_item_id}::integer)
       or (${row.withdrawal_request_id}::integer is not null and wr.id=${row.withdrawal_request_id}::integer)
    order by wri.id desc limit 10
  `)
  const reviews = await db.execute<Record<string, unknown>>(sql`
    select review_action,previous_status,resulting_status,resolution_kind,actor_email,actor_role,
      request_id,reason,reviewed_at
    from order_reconciliation_api.financial_reconciliation_reviews_safe
    where finding_id=${conflictId}
    order by reviewed_at desc,request_id desc limit 50
  `)
  const audit = await db.execute<Record<string, unknown>>(sql`
    select actor_email,actor_role,action_type,request_id,reason,outcome,
      before_state,after_state,error_category,occurred_at
    from order_reconciliation_api.financial_reconciliation_audit_safe
    where finding_reference=${String(conflictId)}
    order by occurred_at desc,request_id desc limit 100
  `)
  return {
    ...mapConflict(row, staleHours(env), true),
    funding: funding.rows.map((entry) => ({
      batchId: count(entry.id), status: String(entry.status), currency: String(entry.currency),
      amount: decimal(entry.cashback_amount), includedAt: iso(entry.created_at),
    })),
    withdrawals: withdrawals.rows.map((entry) => ({
      withdrawalId: count(entry.id), status: String(entry.status),
      amountUsd: decimal(entry.cashback_amount_usd), requestedAt: iso(entry.requested_at), paidAt: iso(entry.paid_at),
    })),
    reviews: reviews.rows.map((entry) => ({
      action:String(entry.review_action),previousStatus:String(entry.previous_status),resolutionKind:optionalText(entry.resolution_kind),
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
    select id,finding_code,status,first_detected_at,last_observed_at
    from order_reconciliation_api.financial_reconciliation_findings_safe
    where parent_order_id=${parentOrderId} and status in ('open','acknowledged')
    order by first_detected_at asc,id asc
  `)
  return result.rows.map((row) => ({
    id:count(row.id),conflictType:String(row.finding_code),reviewStatus:String(row.status),
    firstDetectedAt: iso(row.first_detected_at), lastObservedAt: iso(row.last_observed_at),
  }))
}
