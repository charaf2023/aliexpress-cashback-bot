import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

export interface RetryFailedAllocationInput {
  withdrawalId: number
  allocationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: 'finance'
  requestId: string
  idempotencyKey: string
  reason: string
  confirmRetry: true
}

export interface RetryFailedAllocationResult {
  resultCode: 'retry_recorded' | 'duplicate' | 'not_found' | 'conflict'
  resultingState: string | null
  processingAt: string | null
  retryCount: number
}

export function parseRetryFailedAllocationBody(body: unknown): {
  idempotencyKey: string
  reason: string
  confirmRetry: true
} | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  const allowed = new Set(['idempotencyKey', 'reason', 'confirmRetry'])
  if (Object.keys(value).some((key) => !allowed.has(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason)
    || value.confirmRetry !== true) return null
  return { idempotencyKey, reason, confirmRetry: true }
}

function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

interface RetryRow extends Record<string, unknown> {
  result_code: unknown
  resulting_state: unknown
  processing_at: unknown
  retry_count: unknown
}

export async function retryFailedAllocation(
  input: RetryFailedAllocationInput,
  env: AdminActionDatabaseEnv,
): Promise<RetryFailedAllocationResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<RetryRow>(sql`
    select * from admin_actions_api.retry_failed_allocation(
      ${input.withdrawalId}::integer, ${input.allocationId}::integer,
      ${input.actorSubject}::text, ${input.actorEmail}::text, ${input.actorRole}::text,
      ${input.requestId}::text, ${input.idempotencyKey}::text, ${input.reason}::text,
      ${input.confirmRetry}::boolean
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Allocation retry returned no result.')
  const resultCode = String(row.result_code)
  if (!['retry_recorded', 'duplicate', 'not_found', 'conflict'].includes(resultCode)) {
    throw new Error('Allocation retry returned an unsupported result.')
  }
  return {
    resultCode: resultCode as RetryFailedAllocationResult['resultCode'],
    resultingState: optionalText(row.resulting_state),
    processingAt: row.processing_at instanceof Date ? row.processing_at.toISOString() : optionalText(row.processing_at),
    retryCount: Number(row.retry_count ?? 0),
  }
}
