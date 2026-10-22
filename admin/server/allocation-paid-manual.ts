import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

const USD = /^(0|[1-9]\d{0,29})(\.\d{1,12})?$/
const DZD = /^(0|[1-9]\d{0,29})(\.\d{1,2})?$/
const RATE = /^(0|[1-9]\d{0,17})(\.\d{1,12})?$/
const SOURCE = /^[^\u0000-\u001f\u007f]{2,100}$/
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$/
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export interface ManualPaidBody {
  idempotencyKey: string
  reason: string
  allocatedUsdConfirmation: string
  actualAmount: string
  payoutCurrency: 'USD' | 'DZD'
  usdToDzdRate: string | null
  rateSource: string | null
  rateQuotedAt: string | null
  externalReference: string
  confirmedExternalPayment: true
}

export function parseMarkManualAllocationPaidBody(body: unknown): ManualPaidBody | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const row = body as Record<string, unknown>
  const allowed = ['idempotencyKey','reason','allocatedUsdConfirmation','actualAmount','payoutCurrency',
    'usdToDzdRate','rateSource','rateQuotedAt','externalReference','confirmedExternalPayment']
  if (Object.keys(row).some(key => !allowed.includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(row.idempotencyKey)
  const reason = validateReason(row.reason)
  const payoutCurrency = row.payoutCurrency
  const allocatedUsdConfirmation = row.allocatedUsdConfirmation
  const actualAmount = row.actualAmount
  const externalReference = typeof row.externalReference === 'string' ? row.externalReference.trim() : ''
  if (!idempotencyKey || !reason || reason.length < 3
    || payoutCurrency !== 'USD' && payoutCurrency !== 'DZD'
    || typeof allocatedUsdConfirmation !== 'string' || !USD.test(allocatedUsdConfirmation)
    || typeof actualAmount !== 'string' || !(payoutCurrency === 'DZD' ? DZD : USD).test(actualAmount)
    || allocatedUsdConfirmation === '0' || actualAmount === '0'
    || !REFERENCE.test(externalReference)
    || row.confirmedExternalPayment !== true) return null
  if (payoutCurrency === 'USD') {
    if (row.usdToDzdRate != null || row.rateSource != null || row.rateQuotedAt != null) return null
    return { idempotencyKey, reason, allocatedUsdConfirmation, actualAmount, payoutCurrency,
      usdToDzdRate: null, rateSource: null, rateQuotedAt: null, externalReference, confirmedExternalPayment: true }
  }
  const usdToDzdRate = row.usdToDzdRate
  const rateSource = typeof row.rateSource === 'string' ? row.rateSource.trim() : ''
  const rateQuotedAt = row.rateQuotedAt
  if (typeof usdToDzdRate !== 'string' || !RATE.test(usdToDzdRate) || usdToDzdRate === '0'
    || !SOURCE.test(rateSource)
    || typeof rateQuotedAt !== 'string' || !RFC3339.test(rateQuotedAt)
    || Number.isNaN(new Date(rateQuotedAt).getTime())) return null
  return { idempotencyKey, reason, allocatedUsdConfirmation, actualAmount, payoutCurrency,
    usdToDzdRate, rateSource, rateQuotedAt: new Date(rateQuotedAt).toISOString(),
    externalReference, confirmedExternalPayment: true }
}

export async function markManualAllocationPaid(input: ManualPaidBody & {
  withdrawalId: number; allocationId: number; actorSubject: string; actorEmail: string | null;
  actorRole: 'finance'; requestId: string
}, env: AdminActionDatabaseEnv) {
  const result = await createActionDatabase(env).execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.mark_manual_allocation_paid(
      ${input.withdrawalId}::integer,${input.allocationId}::integer,
      ${input.actorSubject}::text,${input.actorEmail}::text,${input.actorRole}::text,
      ${input.requestId}::text,${input.idempotencyKey}::text,${input.reason}::text,
      ${input.allocatedUsdConfirmation}::text,${input.actualAmount}::text,
      ${input.payoutCurrency}::text,${input.usdToDzdRate}::text,
      ${input.rateSource}::text,${input.rateQuotedAt}::timestamptz,
      ${input.externalReference}::text,${input.confirmedExternalPayment}::boolean)
  `)
  const row = result.rows[0]
  if (!row || !['paid_recorded','duplicate','not_found','conflict'].includes(String(row.result_code))) {
    throw new Error('Manual payout recording returned an invalid result.')
  }
  return { resultCode: String(row.result_code) as 'paid_recorded'|'duplicate'|'not_found'|'conflict',
    resultingState: row.resulting_state == null ? null : String(row.resulting_state),
    paidAt: row.paid_at instanceof Date ? row.paid_at.toISOString() : row.paid_at == null ? null : String(row.paid_at),
    actualPayoutAmount: row.actual_payout_amount == null ? null : String(row.actual_payout_amount),
    actualPayoutCurrency: row.actual_payout_currency == null ? null : String(row.actual_payout_currency),
    exchangeRate: row.exchange_rate == null ? null : String(row.exchange_rate),
    exchangeRateSource: row.exchange_rate_source == null ? null : String(row.exchange_rate_source),
    exchangeRateQuotedAt: row.exchange_rate_quoted_at instanceof Date ? row.exchange_rate_quoted_at.toISOString()
      : row.exchange_rate_quoted_at == null ? null : String(row.exchange_rate_quoted_at),
    maskedExternalReference: row.masked_external_reference == null ? null : String(row.masked_external_reference) }
}
