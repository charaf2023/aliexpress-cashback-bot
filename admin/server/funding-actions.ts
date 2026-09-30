import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

const DECIMAL = /^(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?$/
const CURRENCY = /^[A-Za-z]{3,12}$/

function base(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}
function reason(value: unknown) {
  const parsed = validateReason(value)
  return parsed && parsed.length >= 3 && !/[\u0000-\u001f\u007f]/.test(parsed) ? parsed : null
}

export function parseCreateFundingDraftBody(input: unknown) {
  const value = base(input)
  if (!value || Object.keys(value).some((key) => !['currency','cashbackItemIds','reason','idempotencyKey','confirmSelection'].includes(key))) return null
  const why = reason(value.reason)
  const key = validateIdempotencyKey(value.idempotencyKey)
  if (!why || !key || value.confirmSelection !== true || typeof value.currency !== 'string' || !CURRENCY.test(value.currency)) return null
  if (!Array.isArray(value.cashbackItemIds) || value.cashbackItemIds.length < 1 || value.cashbackItemIds.length > 500) return null
  const ids = value.cashbackItemIds
  if (ids.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) return null
  return { currency: value.currency.toUpperCase(), cashbackItemIds: ids as number[], reason: why, idempotencyKey: key, confirmSelection: true as const }
}

export function parseConfirmFundingBody(input: unknown) {
  const value = base(input)
  if (!value || Object.keys(value).some((key) => !['netReceivedAmount','externalReference','reason','idempotencyKey','confirmFundsReceived'].includes(key))) return null
  const why = reason(value.reason), key = validateIdempotencyKey(value.idempotencyKey)
  if (!why || !key || value.confirmFundsReceived !== true || typeof value.netReceivedAmount !== 'string' || !DECIMAL.test(value.netReceivedAmount)
    || typeof value.externalReference !== 'string' || value.externalReference.trim().length < 1 || value.externalReference.trim().length > 200
    || /[\u0000-\u001f\u007f]/.test(value.externalReference)) return null
  return { netReceivedAmount: value.netReceivedAmount, externalReference: value.externalReference.trim(), reason: why, idempotencyKey: key, confirmFundsReceived: true as const }
}

export function parseCancelFundingBody(input: unknown) {
  const value = base(input)
  if (!value || Object.keys(value).some((key) => !['reason','idempotencyKey','confirmCancel'].includes(key))) return null
  const why = reason(value.reason), key = validateIdempotencyKey(value.idempotencyKey)
  return why && key && value.confirmCancel === true ? { reason: why, idempotencyKey: key, confirmCancel: true as const } : null
}

function safeCount(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value))
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Funding action returned an invalid count.')
  return n
}

export async function createFundingDraft(input: {
  currency: string; cashbackItemIds: number[]; actorSubject: string; actorEmail: string | null; requestId: string; idempotencyKey: string; reason: string
}, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.create_funding_draft(
      ${input.currency}::text, ${input.cashbackItemIds}::integer[], ${input.actorSubject}::text,
      ${input.actorEmail}::text, 'finance'::text, ${input.requestId}::text,
      ${input.idempotencyKey}::text, ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Funding draft creation returned no result.')
  return { resultCode: String(row.result_code), batchId: row.batch_id == null ? null : safeCount(row.batch_id), currency: row.currency == null ? null : String(row.currency), itemCount: safeCount(row.item_count), total: row.total == null ? null : String(row.total) }
}

export async function confirmFundingReceived(input: {
  batchId: number; netReceivedAmount: string; externalReference: string; confirmFundsReceived: true; actorSubject: string; actorEmail: string | null; requestId: string; idempotencyKey: string; reason: string
}, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.confirm_funding_received(
      ${input.batchId}::integer, ${input.netReceivedAmount}::numeric, ${input.externalReference}::text,
      ${input.confirmFundsReceived}::boolean, ${input.actorSubject}::text, ${input.actorEmail}::text,
      'finance'::text, ${input.requestId}::text, ${input.idempotencyKey}::text, ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Funding confirmation returned no result.')
  return { resultCode: String(row.result_code), batchId: row.batch_id == null ? null : safeCount(row.batch_id), status: row.resulting_status == null ? null : String(row.resulting_status), currency: row.currency == null ? null : String(row.currency), fundedTotal: row.funded_total == null ? null : String(row.funded_total), itemCount: safeCount(row.item_count), confirmedAt: row.confirmed_at == null ? null : new Date(String(row.confirmed_at)).toISOString() }
}

export async function cancelFundingDraft(input: {
  batchId: number; actorSubject: string; actorEmail: string | null; requestId: string; idempotencyKey: string; reason: string
}, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.cancel_funding_draft(
      ${input.batchId}::integer, ${input.actorSubject}::text, ${input.actorEmail}::text,
      'finance'::text, ${input.requestId}::text, ${input.idempotencyKey}::text, ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Funding cancellation returned no result.')
  return { resultCode: String(row.result_code), batchId: row.batch_id == null ? null : safeCount(row.batch_id), status: row.resulting_status == null ? null : String(row.resulting_status), cancelledAt: row.cancelled_at == null ? null : new Date(String(row.cancelled_at)).toISOString() }
}
