import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

const EXACT_PAYOUT_DECIMAL = /^(0|[1-9]\d*)(\.\d{1,12})?$/
const EXTERNAL_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{7,255}$/

export interface MarkUsdtAllocationPaidInput {
  withdrawalId: number
  allocationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: 'finance'
  requestId: string
  idempotencyKey: string
  reason: string
  allocatedUsdConfirmation: string
  actualUsdtAmount: string
  externalReference: string
}

export interface MarkUsdtAllocationPaidResult {
  resultCode: 'paid_recorded' | 'duplicate' | 'not_found' | 'conflict'
  resultingState: string | null
  paidAt: string | null
  actualPayoutAmount: string | null
  actualPayoutCurrency: string | null
  maskedExternalReference: string | null
}

interface MarkPaidRow extends Record<string, unknown> {
  result_code: unknown
  resulting_state: unknown
  paid_at: unknown
  actual_payout_amount: unknown
  actual_payout_currency: unknown
  masked_external_reference: unknown
}

function exactPayoutDecimal(value: unknown): string | null {
  return typeof value === 'string' && EXACT_PAYOUT_DECIMAL.test(value) && value !== '0'
    ? value
    : null
}

export function parseMarkUsdtAllocationPaidBody(body: unknown): {
  idempotencyKey: string
  reason: string
  allocatedUsdConfirmation: string
  actualUsdtAmount: string
  externalReference: string
} | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  const allowed = new Set([
    'idempotencyKey', 'reason', 'allocatedUsdConfirmation',
    'actualUsdtAmount', 'externalReference',
  ])
  if (Object.keys(value).some((key) => !allowed.has(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  const allocatedUsdConfirmation = exactPayoutDecimal(value.allocatedUsdConfirmation)
  const actualUsdtAmount = exactPayoutDecimal(value.actualUsdtAmount)
  const externalReference = typeof value.externalReference === 'string'
    ? value.externalReference.trim()
    : ''
  if (!idempotencyKey || !reason || reason.length < 3
    || /[\u0000-\u001f\u007f]/.test(reason)
    || !allocatedUsdConfirmation || !actualUsdtAmount
    || !EXTERNAL_REFERENCE.test(externalReference)) return null
  return {
    idempotencyKey,
    reason,
    allocatedUsdConfirmation,
    actualUsdtAmount,
    externalReference,
  }
}

function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

export async function markUsdtAllocationPaid(
  input: MarkUsdtAllocationPaidInput,
  env: AdminActionDatabaseEnv,
): Promise<MarkUsdtAllocationPaidResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<MarkPaidRow>(sql`
    select * from admin_actions_api.mark_usdt_allocation_paid(
      ${input.withdrawalId}::integer,
      ${input.allocationId}::integer,
      ${input.actorSubject}::text,
      ${input.actorEmail}::text,
      ${input.actorRole}::text,
      ${input.requestId}::text,
      ${input.idempotencyKey}::text,
      ${input.reason}::text,
      ${input.allocatedUsdConfirmation}::text,
      ${input.actualUsdtAmount}::text,
      ${input.externalReference}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('USDT payout recording returned no result.')
  const resultCode = String(row.result_code)
  if (!['paid_recorded', 'duplicate', 'not_found', 'conflict'].includes(resultCode)) {
    throw new Error('USDT payout recording returned an unsupported result.')
  }
  return {
    resultCode: resultCode as MarkUsdtAllocationPaidResult['resultCode'],
    resultingState: optionalText(row.resulting_state),
    paidAt: row.paid_at instanceof Date ? row.paid_at.toISOString() : optionalText(row.paid_at),
    actualPayoutAmount: optionalText(row.actual_payout_amount),
    actualPayoutCurrency: optionalText(row.actual_payout_currency),
    maskedExternalReference: optionalText(row.masked_external_reference),
  }
}
