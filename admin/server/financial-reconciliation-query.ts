export const FINANCIAL_RECONCILIATION_STATUSES = ['open','acknowledged','resolved'] as const
export const FINANCIAL_RECONCILIATION_RESOLUTIONS = ['system_cleared','external_verified','false_positive'] as const
export const FINANCIAL_RECONCILIATION_SEVERITIES = ['critical','warning','info'] as const
export const FINANCIAL_RECONCILIATION_CATEGORIES = ['provider_order','cashback_math','funding','withdrawal','split_payout','terminal_immutability'] as const
export const FINANCIAL_RECONCILIATION_ENTITY_TYPES = ['parent_order','claim','cashback_item','funding_batch','funding_mapping','withdrawal','payout_allocation'] as const

export interface FinancialReconciliationPageInput {
  page: number
  limit: number
  status?: typeof FINANCIAL_RECONCILIATION_STATUSES[number]
  resolutionKind?: typeof FINANCIAL_RECONCILIATION_RESOLUTIONS[number]
  severity?: typeof FINANCIAL_RECONCILIATION_SEVERITIES[number]
  category?: typeof FINANCIAL_RECONCILIATION_CATEGORIES[number]
  entityType?: typeof FINANCIAL_RECONCILIATION_ENTITY_TYPES[number]
  currency?: string
  detectedHours?: number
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
  const rawStatus=url.searchParams.get('status')??url.searchParams.get('reviewStatus')??'open'
  const status=rawStatus==='all'?undefined:oneOf(rawStatus,FINANCIAL_RECONCILIATION_STATUSES)
  const resolutionKind=oneOf(url.searchParams.get('resolutionKind'),FINANCIAL_RECONCILIATION_RESOLUTIONS)
  const severity=oneOf(url.searchParams.get('severity'),FINANCIAL_RECONCILIATION_SEVERITIES)
  const category=oneOf(url.searchParams.get('category'),FINANCIAL_RECONCILIATION_CATEGORIES)
  const entityType=oneOf(url.searchParams.get('entityType'),FINANCIAL_RECONCILIATION_ENTITY_TYPES)
  if(status===null||resolutionKind===null||severity===null||category===null||entityType===null)return null
  const currency=url.searchParams.get('currency')?.trim().toUpperCase()||undefined
  if(currency!==undefined&&!/^[A-Z]{3,12}$/.test(currency))return null
  const detectedText=url.searchParams.get('detectedHours')
  const detectedHours=detectedText===null||detectedText===''?undefined:positiveInteger(detectedText,24*3650)
  if(detectedHours===null)return null
  return {page,limit,status:status??undefined,resolutionKind:resolutionKind??undefined,severity:severity??undefined,
    category:category??undefined,entityType:entityType??undefined,currency,detectedHours}
}
