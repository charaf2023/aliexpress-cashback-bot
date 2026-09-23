import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

const EXACT_PAYOUT_DECIMAL = /^(0|[1-9]\d{0,29})(\.\d{1,12})?$/
const EXACT_RATE_DECIMAL = /^(0|[1-9]\d{0,17})(\.\d{1,12})?$/
const EXACT_DZD_DECIMAL = /^(0|[1-9]\d{0,29})(\.\d{1,2})?$/
const SAFE_RATE_SOURCE = /^[^\u0000-\u001f\u007f]{2,100}$/
const OPTIONAL_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$/
const RFC3339_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export interface MarkMobileAllocationPaidInput {
  withdrawalId: number
  allocationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: 'finance'
  requestId: string
  idempotencyKey: string
  reason: string
  allocatedUsdConfirmation: string
  usdToDzdRate: string
  rateSource: string
  rateQuotedAt: string
  actualDzdAmount: string
  externalReference: string | null
  confirmedExternalTopup: true
}

export interface MarkMobileAllocationPaidResult {
  resultCode: 'paid_recorded' | 'duplicate' | 'not_found' | 'conflict'
  resultingState: string | null
  paidAt: string | null
  actualPayoutAmount: string | null
  actualPayoutCurrency: string | null
  exchangeRate: string | null
  exchangeRateSource: string | null
  exchangeRateQuotedAt: string | null
  maskedExternalReference: string | null
}

interface MarkPaidRow extends Record<string, unknown> {
  result_code: unknown
  resulting_state: unknown
  paid_at: unknown
  actual_payout_amount: unknown
  actual_payout_currency: unknown
  exchange_rate: unknown
  exchange_rate_source: unknown
  exchange_rate_quoted_at: unknown
  masked_external_reference: unknown
}

function positiveDecimal(value: unknown, pattern: RegExp): string | null {
  return typeof value === 'string' && pattern.test(value) && value !== '0' ? value : null
}

function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function timestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !RFC3339_TIMESTAMP.test(value)) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function parseMarkMobileAllocationPaidBody(body: unknown): {
  idempotencyKey: string
  reason: string
  allocatedUsdConfirmation: string
  usdToDzdRate: string
  rateSource: string
  rateQuotedAt: string
  actualDzdAmount: string
  externalReference: string | null
  confirmedExternalTopup: true
} | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  const allowed = new Set([
    'idempotencyKey', 'reason', 'allocatedUsdConfirmation', 'usdToDzdRate',
    'rateSource', 'rateQuotedAt', 'actualDzdAmount', 'externalReference',
    'confirmedExternalTopup',
  ])
  if (Object.keys(value).some((key) => !allowed.has(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  const allocatedUsdConfirmation = positiveDecimal(value.allocatedUsdConfirmation, EXACT_PAYOUT_DECIMAL)
  const usdToDzdRate = positiveDecimal(value.usdToDzdRate, EXACT_RATE_DECIMAL)
  const actualDzdAmount = positiveDecimal(value.actualDzdAmount, EXACT_DZD_DECIMAL)
  const rateSource = typeof value.rateSource === 'string' ? value.rateSource.trim() : ''
  const rateQuotedAt = timestamp(value.rateQuotedAt)
  const normalizedReference = typeof value.externalReference === 'string'
    ? value.externalReference.trim()
    : value.externalReference == null ? '' : null
  const externalReference = normalizedReference === '' ? null : normalizedReference
  if (!idempotencyKey || !reason || reason.length < 3
    || /[\u0000-\u001f\u007f]/.test(reason)
    || !allocatedUsdConfirmation || !usdToDzdRate || !actualDzdAmount
    || !SAFE_RATE_SOURCE.test(rateSource) || !rateQuotedAt
    || externalReference === null && normalizedReference === null
    || externalReference !== null && !OPTIONAL_REFERENCE.test(externalReference)
    || value.confirmedExternalTopup !== true) return null
  return {
    idempotencyKey,
    reason,
    allocatedUsdConfirmation,
    usdToDzdRate,
    rateSource,
    rateQuotedAt,
    actualDzdAmount,
    externalReference,
    confirmedExternalTopup: true,
  }
}

export async function markMobileAllocationPaid(
  input: MarkMobileAllocationPaidInput,
  env: AdminActionDatabaseEnv,
): Promise<MarkMobileAllocationPaidResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<MarkPaidRow>(sql`
    select * from admin_actions_api.mark_mobile_allocation_paid(
      ${input.withdrawalId}::integer,
      ${input.allocationId}::integer,
      ${input.actorSubject}::text,
      ${input.actorEmail}::text,
      ${input.actorRole}::text,
      ${input.requestId}::text,
      ${input.idempotencyKey}::text,
      ${input.reason}::text,
      ${input.allocatedUsdConfirmation}::text,
      ${input.usdToDzdRate}::text,
      ${input.rateSource}::text,
      ${input.rateQuotedAt}::timestamptz,
      ${input.actualDzdAmount}::text,
      ${input.externalReference}::text,
      ${input.confirmedExternalTopup}::boolean
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Mobile payout recording returned no result.')
  const resultCode = String(row.result_code)
  if (!['paid_recorded', 'duplicate', 'not_found', 'conflict'].includes(resultCode)) {
    throw new Error('Mobile payout recording returned an unsupported result.')
  }
  return {
    resultCode: resultCode as MarkMobileAllocationPaidResult['resultCode'],
    resultingState: optionalText(row.resulting_state),
    paidAt: row.paid_at instanceof Date ? row.paid_at.toISOString() : optionalText(row.paid_at),
    actualPayoutAmount: optionalText(row.actual_payout_amount),
    actualPayoutCurrency: optionalText(row.actual_payout_currency),
    exchangeRate: optionalText(row.exchange_rate),
    exchangeRateSource: optionalText(row.exchange_rate_source),
    exchangeRateQuotedAt: row.exchange_rate_quoted_at instanceof Date
      ? row.exchange_rate_quoted_at.toISOString()
      : optionalText(row.exchange_rate_quoted_at),
    maskedExternalReference: optionalText(row.masked_external_reference),
  }
}
