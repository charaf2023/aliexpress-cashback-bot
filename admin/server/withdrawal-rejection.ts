import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

export const REJECT_WITHDRAWAL_ACTION = 'withdrawal.reject' as const

export interface RejectWithdrawalInput {
  withdrawalId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: string
  requestId: string
  idempotencyKey: string
  reason: string
}

export interface RejectWithdrawalResult extends Record<string, unknown> {
  result_code: 'withdrawal_rejected' | 'duplicate' | 'not_found' | 'conflict'
  resulting_status: string | null
  rejected_at: string | Date | null
  released_item_count: number
  released_amount_usd: string | null
  notification_queued: boolean
}

export function parseRejectWithdrawalBody(body: unknown): { idempotencyKey: string; reason: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some(key => !['idempotencyKey', 'reason'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason)) return null
  return { idempotencyKey, reason }
}

export async function rejectWithdrawal(
  input: RejectWithdrawalInput,
  env: AdminActionDatabaseEnv,
): Promise<RejectWithdrawalResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<RejectWithdrawalResult>(sql`
    select * from admin_actions_api.reject_withdrawal(
      ${input.withdrawalId}::integer,
      ${input.actorSubject}::text,
      ${input.actorEmail}::text,
      ${input.actorRole}::text,
      ${input.requestId}::text,
      ${input.idempotencyKey}::text,
      ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row || !['withdrawal_rejected', 'duplicate', 'not_found', 'conflict'].includes(row.result_code)) {
    throw new Error('Withdrawal rejection action returned an invalid result.')
  }
  return row
}
