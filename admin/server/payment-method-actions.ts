import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateExactDecimal, validateIdempotencyKey, validateReason } from './action-security'
import { compareExactUsd } from '../../src/withdrawals/exact-decimal'
import type { WithdrawalMethodPresentation } from '../../src/withdrawals/method-presentation'

const CODE = /^[a-z][a-z0-9_]{1,31}$/
const CURRENCY = /^[A-Z0-9]{3,12}$/
const DESTINATION_TYPES = new Set(['usdt_wallet', 'mobile_topup', 'manual_payout', 'account_identifier'])

export interface MethodActionContext {
  actorSubject: string; actorEmail: string | null; actorRole: string
  requestId: string; idempotencyKey: string; reason: string
}

export interface MethodConfiguration {
  code: string; displayName: string; payoutCurrency: string; displayOrder: number
  minimumAllocationUsd: string; maximumAllocationUsd: string | null
  destinationType: string; customerInstructions: string; adminInstructions: string
}

export interface MethodActionResult extends Record<string, unknown> {
  result_code: 'created' | 'updated' | 'enabled' | 'disabled' | 'duplicate' | 'not_found' | 'conflict'
  method_id: number | null
  enabled: boolean | null
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null
  const result = value.trim()
  return result.length >= min && result.length <= max && !/[\u0000-\u001f\u007f]/.test(result) ? result : null
}

export function parseMethodConfigurationBody(body: unknown): { idempotencyKey: string; reason: string; config: MethodConfiguration } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  const allowed = new Set(['idempotencyKey','reason','code','displayName','payoutCurrency','displayOrder','minimumAllocationUsd','maximumAllocationUsd','destinationType','customerInstructions','adminInstructions'])
  if (Object.keys(value).some(key => !allowed.has(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  const code = text(value.code, 2, 32)
  const displayName = text(value.displayName, 1, 80)
  const payoutCurrency = text(value.payoutCurrency, 3, 12)
  const minimumAllocationUsd = validateExactDecimal(value.minimumAllocationUsd)
  const maximumAllocationUsd = value.maximumAllocationUsd === null || value.maximumAllocationUsd === ''
    ? null : validateExactDecimal(value.maximumAllocationUsd)
  const destinationType = text(value.destinationType, 2, 40)
  const customerInstructions = text(value.customerInstructions, 1, 500)
  const adminInstructions = text(value.adminInstructions, 1, 1000)
  let invalidRange = false
  try { invalidRange = maximumAllocationUsd !== null && minimumAllocationUsd !== null && compareExactUsd(maximumAllocationUsd, minimumAllocationUsd) < 0 }
  catch { return null }
  if (!idempotencyKey || !reason || reason.length < 3 || !code || !CODE.test(code)
    || !displayName || !payoutCurrency || !CURRENCY.test(payoutCurrency)
    || typeof value.displayOrder !== 'number' || !Number.isSafeInteger(value.displayOrder) || value.displayOrder < 0 || value.displayOrder > 10000
    || !minimumAllocationUsd || minimumAllocationUsd === '0'
    || invalidRange
    || !destinationType || !DESTINATION_TYPES.has(destinationType)
    || destinationType === 'manual_payout' && !['USD', 'DZD'].includes(payoutCurrency)
    || !customerInstructions || !adminInstructions) return null
  return { idempotencyKey, reason, config: { code, displayName, payoutCurrency, displayOrder: value.displayOrder, minimumAllocationUsd, maximumAllocationUsd, destinationType, customerInstructions, adminInstructions } }
}

export function parseMethodToggleBody(body: unknown): { idempotencyKey: string; reason: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some(key => !['idempotencyKey','reason'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  return idempotencyKey && reason && reason.length >= 3 ? { idempotencyKey, reason } : null
}

export async function configureWithdrawalMethod(
  operation: 'create' | 'update', methodId: number | null,
  input: MethodActionContext & { config: MethodConfiguration }, env: AdminActionDatabaseEnv,
): Promise<MethodActionResult> {
  const c = input.config
  const db = createActionDatabase(env)
  const result = c.destinationType === 'manual_payout'
    ? await db.execute<MethodActionResult>(sql`
    select * from admin_actions_api.configure_manual_withdrawal_method(
      ${operation}::text, ${methodId}::integer, ${c.code}::text, ${c.displayName}::text,
      ${c.payoutCurrency}::text, ${c.displayOrder}::integer, ${c.minimumAllocationUsd}::numeric,
      ${c.maximumAllocationUsd}::numeric, ${c.customerInstructions}::text, ${c.adminInstructions}::text,
      ${input.actorSubject}::text, ${input.actorEmail}::text, ${input.actorRole}::text,
      ${input.requestId}::text, ${input.idempotencyKey}::text, ${input.reason}::text)
  `)
    : await db.execute<MethodActionResult>(sql`
    select * from admin_actions_api.configure_withdrawal_method(
      ${operation}::text, ${methodId}::integer, ${c.code}::text, ${c.displayName}::text,
      ${c.payoutCurrency}::text, ${c.displayOrder}::integer, ${c.minimumAllocationUsd}::numeric,
      ${c.maximumAllocationUsd}::numeric, ${c.destinationType}::text,
      ${c.customerInstructions}::text, ${c.adminInstructions}::text,
      ${input.actorSubject}::text, ${input.actorEmail}::text, ${input.actorRole}::text,
      ${input.requestId}::text, ${input.idempotencyKey}::text, ${input.reason}::text)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Payment method action returned no result.')
  return row
}

export async function setWithdrawalMethodEnabled(
  methodId: number, enabled: boolean, input: MethodActionContext, env: AdminActionDatabaseEnv,
  processor?: string,
): Promise<MethodActionResult> {
  const db = createActionDatabase(env)
  const result = processor === 'manual_payout'
    ? await db.execute<MethodActionResult>(sql`
    select * from admin_actions_api.set_manual_withdrawal_method_enabled(
      ${methodId}::integer, ${enabled}::boolean, ${input.actorSubject}::text,
      ${input.actorEmail}::text, ${input.actorRole}::text, ${input.requestId}::text,
      ${input.idempotencyKey}::text, ${input.reason}::text)
  `)
    : await db.execute<MethodActionResult>(sql`
    select * from admin_actions_api.set_withdrawal_method_enabled(
      ${methodId}::integer, ${enabled}::boolean, ${input.actorSubject}::text,
      ${input.actorEmail}::text, ${input.actorRole}::text, ${input.requestId}::text,
      ${input.idempotencyKey}::text, ${input.reason}::text)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Payment method toggle returned no result.')
  return row
}

export async function configureWithdrawalMethodPresentation(
  methodId: number, presentation: WithdrawalMethodPresentation, input: MethodActionContext,
  env: AdminActionDatabaseEnv,
): Promise<{ result_code: 'updated' | 'duplicate' | 'not_found' | 'invalid_configuration'; method_id: number | null }> {
  const result = await createActionDatabase(env).execute<{ result_code: 'updated' | 'duplicate' | 'not_found' | 'invalid_configuration'; method_id: number | null }>(sql`
    select * from admin_actions_api.configure_withdrawal_method_presentation(
      ${methodId}::integer, ${JSON.stringify(presentation)}::jsonb,
      ${input.actorSubject}::text, ${input.actorEmail}::text, ${input.actorRole}::text,
      ${input.requestId}::text, ${input.idempotencyKey}::text, ${input.reason}::text)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Payment method presentation action returned no result.')
  return row
}
