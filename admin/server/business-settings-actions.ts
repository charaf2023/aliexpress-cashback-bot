import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

export interface BusinessSettingActionInput {
  value: string | number
  expectedVersionId: number
  idempotencyKey: string
  reason: string
  confirmFutureOnly: true
}

export function parseMinimumWithdrawalAction(body: unknown): BusinessSettingActionInput | null {
  const value = parseCommon(body)
  if (!value || typeof value.value !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(value.value)
    || !/[1-9]/.test(value.value) || value.value.length > 20) return null
  return { value: value.value, expectedVersionId: value.expectedVersionId as number,
    idempotencyKey: value.idempotencyKey as string, reason: value.reason as string, confirmFutureOnly: true }
}

export function parseCustomerShareAction(body: unknown): BusinessSettingActionInput | null {
  const value = parseCommon(body)
  if (!value || typeof value.value !== 'number' || !Number.isSafeInteger(value.value)
    || value.value < 1 || value.value > 10000) return null
  return { value: value.value, expectedVersionId: value.expectedVersionId as number,
    idempotencyKey: value.idempotencyKey as string, reason: value.reason as string, confirmFutureOnly: true }
}

function parseCommon(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some(key => !['value','expectedVersionId','idempotencyKey','reason','confirmFutureOnly'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason)
    || !Number.isSafeInteger(value.expectedVersionId) || Number(value.expectedVersionId) < 1
    || value.confirmFutureOnly !== true) return null
  return { ...value, idempotencyKey, reason, expectedVersionId: Number(value.expectedVersionId) }
}

export interface BusinessSettingActionContext {
  actorSubject: string
  actorEmail: string | null
  actorRole: string
  requestId: string
}

export async function updateMinimumWithdrawal(
  input: BusinessSettingActionInput & BusinessSettingActionContext,
  env: AdminActionDatabaseEnv,
) {
  const result = await createActionDatabase(env).execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.set_minimum_withdrawal_usd(
      ${input.value as string}::numeric,${input.expectedVersionId}::integer,
      ${input.actorSubject}::text,${input.actorEmail}::text,${input.actorRole}::text,
      ${input.requestId}::text,${input.idempotencyKey}::text,${input.reason}::text)
  `)
  if (!result.rows[0]) throw new Error('Minimum withdrawal setting returned no result.')
  return result.rows[0]
}

export async function updateCustomerShare(
  input: BusinessSettingActionInput & BusinessSettingActionContext,
  env: AdminActionDatabaseEnv,
) {
  const result = await createActionDatabase(env).execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.set_customer_share_bps(
      ${input.value as number}::integer,${input.expectedVersionId}::integer,
      ${input.actorSubject}::text,${input.actorEmail}::text,${input.actorRole}::text,
      ${input.requestId}::text,${input.idempotencyKey}::text,${input.reason}::text)
  `)
  if (!result.rows[0]) throw new Error('Customer share setting returned no result.')
  return result.rows[0]
}
