export const FINANCIAL_RECONCILIATION_STATUSES = ['open','acknowledged','resolved_external'] as const
export const FINANCIAL_RECONCILIATION_TYPES = [
  'provider_invalid_after_funding',
  'provider_reversal_after_reservation',
  'provider_reversal_after_payment',
  'commission_reduced_after_funding',
  'settlement_amount_changed_after_funding',
  'settlement_currency_changed_after_funding',
] as const
export const COMMITTED_CASHBACK_STATES = ['available','reserved_for_withdrawal','paid'] as const
export const RECONCILIATION_DETECTION_SOURCES = ['scheduled','manual_future'] as const
const PROVIDER_STATUSES = ['Payment Completed','Buyer Confirmed Receipt','Completed Settlement','Invalid'] as const

export interface FinancialReconciliationPageInput {
  page: number
  limit: number
  reviewStatus?: typeof FINANCIAL_RECONCILIATION_STATUSES[number]
  conflictType?: typeof FINANCIAL_RECONCILIATION_TYPES[number]
  cashbackState?: typeof COMMITTED_CASHBACK_STATES[number]
  providerStatus?: typeof PROVIDER_STATUSES[number]
  detectionSource?: typeof RECONCILIATION_DETECTION_SOURCES[number]
  ageHours?: number
  userId?: number
  orderId?: string
}

function oneOf<T extends readonly string[]>(value: string | null, values: T): T[number] | undefined | null {
  if (value === null || value === '') return undefined
  return values.includes(value as T[number]) ? value as T[number] : null
}

function positiveInteger(value: string | null, maximum: number): number | null {
  if (value === null || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null
}

export function parseFinancialReconciliationPageInput(url: URL): FinancialReconciliationPageInput | null {
  const page = positiveInteger(url.searchParams.get('page') ?? '1', 1_000_000)
  const limit = positiveInteger(url.searchParams.get('limit') ?? '25', 100)
  if (page === null || limit === null) return null
  const rawStatus = url.searchParams.get('reviewStatus') ?? 'open'
  const reviewStatus = rawStatus === 'all' ? undefined : oneOf(rawStatus, FINANCIAL_RECONCILIATION_STATUSES)
  const conflictType = oneOf(url.searchParams.get('conflictType'), FINANCIAL_RECONCILIATION_TYPES)
  const cashbackState = oneOf(url.searchParams.get('cashbackState'), COMMITTED_CASHBACK_STATES)
  const providerStatus = oneOf(url.searchParams.get('providerStatus'), PROVIDER_STATUSES)
  const detectionSource = oneOf(url.searchParams.get('detectionSource'), RECONCILIATION_DETECTION_SOURCES)
  if (reviewStatus === null || conflictType === null || cashbackState === null
    || providerStatus === null || detectionSource === null) return null
  const ageText = url.searchParams.get('ageHours')
  const ageHours = ageText === null || ageText === '' ? undefined : positiveInteger(ageText, 24 * 3650)
  const userText = url.searchParams.get('user')
  const userId = userText === null || userText === '' ? undefined : positiveInteger(userText, 2_147_483_647)
  const orderId = url.searchParams.get('order')?.trim() || undefined
  if (ageHours === null || userId === null
    || (orderId !== undefined && (orderId.length > 128 || /[\u0000-\u001f\u007f]/.test(orderId)))) return null
  return {
    page, limit, reviewStatus: reviewStatus ?? undefined,
    conflictType: conflictType ?? undefined, cashbackState: cashbackState ?? undefined,
    providerStatus: providerStatus ?? undefined, detectionSource: detectionSource ?? undefined,
    ageHours, userId, orderId,
  }
}
