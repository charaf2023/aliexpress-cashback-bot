import { sql } from 'drizzle-orm'
import { validateIdempotencyKey, validateReason, type AdminRole } from './action-security'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export type FinancialReconciliationReviewAction = 'acknowledge' | 'external_verified' | 'false_positive'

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
  actorRole: AdminRole
  requestId: string
  idempotencyKey: string
  reason: string
}, env: AdminActionDatabaseEnv) {
  if (input.actorRole !== 'owner' && input.actorRole !== 'finance') throw new Error('Financial reconciliation role is invalid.')
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.review_financial_reconciliation_finding(
      ${input.conflictId}::bigint, ${input.action}::text, ${input.actorSubject}::text,
      ${input.actorEmail}::text, ${input.actorRole}::text, ${input.requestId}::text,
      ${input.idempotencyKey}::text, ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Financial reconciliation review returned no result.')
  return {
    resultCode: String(row.result_code),
    resultingStatus: row.resulting_status == null ? null : String(row.resulting_status),
    resolutionKind: row.resolution_kind == null ? null : String(row.resolution_kind),
    reviewedAt: row.reviewed_at == null ? null : new Date(String(row.reviewed_at)).toISOString(),
  }
}
