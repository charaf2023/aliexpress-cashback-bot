import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

export const START_WITHDRAWAL_PROCESSING_ACTION = 'withdrawal.start_processing' as const

export interface StartWithdrawalProcessingInput {
  withdrawalId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: string
  requestId: string
  idempotencyKey: string
  reason: string
}

export interface StartWithdrawalProcessingResult extends Record<string, unknown> {
  result_code: 'processing_started' | 'duplicate' | 'not_found' | 'conflict'
  resulting_status: string | null
  processing_at: string | Date | null
}

export function parseStartProcessingBody(body: unknown): { idempotencyKey: string; reason: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some(key => !['idempotencyKey', 'reason'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason)) return null
  return { idempotencyKey, reason }
}

export async function startWithdrawalProcessing(
  input: StartWithdrawalProcessingInput,
  env: AdminActionDatabaseEnv,
): Promise<StartWithdrawalProcessingResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<StartWithdrawalProcessingResult>(sql`
    select * from admin_actions_api.start_withdrawal_processing(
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
  if (!row || !['processing_started', 'duplicate', 'not_found', 'conflict'].includes(row.result_code)) {
    throw new Error('Withdrawal processing action returned an invalid result.')
  }
  return row
}
