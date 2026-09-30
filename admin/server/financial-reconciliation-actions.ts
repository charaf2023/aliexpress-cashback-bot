import { sql } from 'drizzle-orm'
import { validateIdempotencyKey, validateReason } from './action-security'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export type FinancialReconciliationReviewAction = 'acknowledge' | 'resolve_external'

export interface FinancialReconciliationReviewBody {
  idempotencyKey: string
  reason: string
  confirmReview: true
}

export function parseFinancialReconciliationReviewBody(body: unknown): FinancialReconciliationReviewBody | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some((key) => !['idempotencyKey','reason','confirmReview'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason)
    || value.confirmReview !== true) return null
  return { idempotencyKey, reason, confirmReview:true }
}

export async function reviewFinancialReconciliationConflict(input: {
  conflictId: number
  action: FinancialReconciliationReviewAction
  actorSubject: string
  actorEmail: string | null
  requestId: string
  idempotencyKey: string
  reason: string
}, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.review_order_financial_reconciliation_conflict(
      ${input.conflictId}::bigint, ${input.action}::text, ${input.actorSubject}::text,
      ${input.actorEmail}::text, 'finance'::text, ${input.requestId}::text,
      ${input.idempotencyKey}::text, ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Financial reconciliation review returned no result.')
  return {
    resultCode: String(row.result_code) as 'acknowledged' | 'resolved_external' | 'duplicate'
      | 'not_found' | 'already_acknowledged' | 'already_resolved' | 'conflict',
    resultingStatus: row.resulting_status == null ? null : String(row.resulting_status),
    reviewedAt: row.reviewed_at == null ? null : new Date(String(row.reviewed_at)).toISOString(),
  }
}
