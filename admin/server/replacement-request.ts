import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

export function parseReplacementRequestBody(body: unknown): { idempotencyKey: string; reason: string; confirmFixedAmount: true } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some((key) => !['idempotencyKey','reason','confirmFixedAmount'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason) || value.confirmFixedAmount !== true) return null
  return { idempotencyKey, reason, confirmFixedAmount: true }
}

export async function requestAllocationReplacement(input: {
  withdrawalId: number; allocationId: number; actorSubject: string; actorEmail: string | null; requestId: string; idempotencyKey: string; reason: string; confirmFixedAmount: true
}, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`select * from admin_actions_api.request_allocation_replacement(
    ${input.withdrawalId}::integer, ${input.allocationId}::integer, ${input.actorSubject}::text,
    ${input.actorEmail}::text, 'finance'::text, ${input.requestId}::text, ${input.idempotencyKey}::text,
    ${input.reason}::text, ${input.confirmFixedAmount}::boolean)`)
  const row = result.rows[0]
  if (!row) throw new Error('Replacement request returned no result.')
  return { resultCode: String(row.result_code), requestId: row.replacement_request_id == null ? null : Number(row.replacement_request_id), amountUsd: row.amount_usd == null ? null : String(row.amount_usd), expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at == null ? null : String(row.expires_at) }
}

export async function enqueueReplacementNotification(requestId: number, env: AdminActionDatabaseEnv): Promise<string> {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`select admin_actions_api.enqueue_replacement_notification(${requestId}::integer) as result_code`)
  return String(result.rows[0]?.result_code ?? 'conflict')
}
