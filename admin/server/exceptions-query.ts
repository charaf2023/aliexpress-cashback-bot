export const EXCEPTION_SEVERITIES = ['urgent', 'attention', 'info'] as const
export const EXCEPTION_CATEGORIES = ['orders', 'funding', 'withdrawals', 'payout_allocations', 'reconciliation', 'support', 'notifications', 'system_jobs'] as const
export const EXCEPTION_ENTITY_TYPES = ['claim', 'parent_order', 'cashback_item', 'funding_batch', 'withdrawal', 'payout_allocation', 'reconciliation_finding', 'support_ticket', 'notification', 'scheduled_job'] as const
export const EXCEPTION_DOMAINS = ['finance', 'operations', 'support'] as const
export const EXCEPTION_AGE_BANDS = ['1h', '4h', '24h', '72h', '7d', '30d'] as const

export interface ExceptionsPageInput {
  page: number
  limit: number
  severity?: typeof EXCEPTION_SEVERITIES[number]
  category?: typeof EXCEPTION_CATEGORIES[number]
  ageBand?: typeof EXCEPTION_AGE_BANDS[number]
  entityType?: typeof EXCEPTION_ENTITY_TYPES[number]
  assignedDomain?: typeof EXCEPTION_DOMAINS[number]
  currency?: string
}

export const EXCEPTION_AGE_SECONDS: Record<typeof EXCEPTION_AGE_BANDS[number], number> = {
  '1h': 3_600, '4h': 14_400, '24h': 86_400, '72h': 259_200, '7d': 604_800, '30d': 2_592_000,
}

function oneOf<T extends readonly string[]>(value:string|null, values:T):T[number]|undefined|null {
  if(value===null||value==='')return undefined
  return values.includes(value as T[number]) ? value as T[number] : null
}

function positiveInteger(value:string|null, maximum:number):number|null {
  if(value===null||!/^\d+$/.test(value)||value==='0')return null
  const parsed=Number(value)
  return Number.isSafeInteger(parsed)&&parsed<=maximum?parsed:null
}

export function parseExceptionsPageInput(url:URL):ExceptionsPageInput|null {
  const page=positiveInteger(url.searchParams.get('page')??'1',1_000_000)
  const limit=positiveInteger(url.searchParams.get('limit')??'25',100)
  const severity=oneOf(url.searchParams.get('severity'),EXCEPTION_SEVERITIES)
  const category=oneOf(url.searchParams.get('category'),EXCEPTION_CATEGORIES)
  const ageBand=oneOf(url.searchParams.get('age'),EXCEPTION_AGE_BANDS)
  const entityType=oneOf(url.searchParams.get('entityType'),EXCEPTION_ENTITY_TYPES)
  const assignedDomain=oneOf(url.searchParams.get('assignedDomain'),EXCEPTION_DOMAINS)
  if(page===null||limit===null||severity===null||category===null||ageBand===null||entityType===null||assignedDomain===null)return null
  const currency=url.searchParams.get('currency')?.trim().toUpperCase()||undefined
  if(currency!==undefined&&!/^[A-Z]{3,12}$/.test(currency))return null
  return {page,limit,severity:severity??undefined,category:category??undefined,ageBand:ageBand??undefined,
    entityType:entityType??undefined,assignedDomain:assignedDomain??undefined,currency}
}
