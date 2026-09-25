import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

export function parseFinalizeWithdrawalBody(body: unknown): { idempotencyKey: string; reason: string; confirmAllEffectiveAllocationsPaid: true } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some((key) => !['idempotencyKey', 'reason', 'confirmAllEffectiveAllocationsPaid'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason) || value.confirmAllEffectiveAllocationsPaid !== true) return null
  return { idempotencyKey, reason, confirmAllEffectiveAllocationsPaid: true }
}

export async function finalizeWithdrawalPaid(input: {
  withdrawalId: number; actorSubject: string; actorEmail: string | null; actorRole: string;
  requestId: string; idempotencyKey: string; reason: string; confirmAllEffectiveAllocationsPaid: true
}, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`select * from admin_actions_api.finalize_withdrawal_paid(
    ${input.withdrawalId}::integer, ${input.actorSubject}::text, ${input.actorEmail}::text,
    ${input.actorRole}::text, ${input.requestId}::text, ${input.idempotencyKey}::text,
    ${input.reason}::text, ${input.confirmAllEffectiveAllocationsPaid}::boolean)`)
  const row = result.rows[0]
  if (!row) throw new Error('Withdrawal finalization returned no result.')
  return {
    resultCode: String(row.result_code), resultingStatus: String(row.resulting_status),
    paidAt: row.paid_at == null ? null : row.paid_at instanceof Date ? row.paid_at.toISOString() : String(row.paid_at),
    effectiveAllocationCount: Number(row.effective_allocation_count ?? 0),
    paidTotalUsd: row.paid_total_usd == null ? null : String(row.paid_total_usd),
    cashbackItemCount: Number(row.cashback_item_count ?? 0),
  }
}
