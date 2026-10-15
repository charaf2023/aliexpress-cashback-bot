import { hasCapability, type AdminActor } from './action-security'
import { getBusinessAnalytics, getCanonicalWithdrawalExecutiveSummary, getCanonicalWithdrawalFlowTrend } from './analytics-read-service'
import { getChannelFunnelAnalytics, getChannelFunnelExecutiveTrend, getChannelFunnelPaidCustomers, type ChannelFunnelEnv } from './channel-funnel-read-service'
import { getExecutiveExceptionSummary, type ExceptionVisibility, type ExceptionsReadEnv } from './exceptions-read-service'
import { getCanonicalSettledEconomicsTrend, getCanonicalTreasuryPeriodEconomics, getTreasury } from './treasury-read-service'
import type { AnalyticsPeriod } from './analytics-query'
import type { ChannelFunnelInput } from './channel-funnel-query'
import type { AdminReadEnv } from './read-service'

export const EXECUTIVE_PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'previous_month',
  'this_year',
] as const

export type ExecutivePreset = typeof EXECUTIVE_PRESETS[number]
export type ExecutivePeriodKind = 'ROLLING' | 'CALENDAR'
export type ExecutiveMetricSemantics = 'CURRENT_SNAPSHOT' | 'PERIOD_FLOW'
export type ExecutiveSectionStatus =
  | 'available'
  | 'unavailable'
  | 'unauthorized'
  | 'temporarily_unavailable'
  | 'not_implemented_yet'

export interface ExecutiveDashboardRequest {
  preset: ExecutivePreset
  currency: string | null
}

export interface ExecutivePeriod {
  preset: ExecutivePreset
  kind: ExecutivePeriodKind
  start: string
  end: string
  previousStart: string
  previousEnd: string
  timezone: 'UTC'
}

export interface CurrencyAmount {
  currency: string
  amount: string
}

export interface ExecutiveSectionResult<T> {
  status: ExecutiveSectionStatus
  readAt: string
  data?: T
  errorCategory?: 'reader_unavailable' | 'unsafe_payload'
}

export const EXECUTIVE_SECTION_KEYS = [
  'coverage',
  'businessPulse',
  'growth',
  'acquisition',
  'liabilities',
  'withdrawals',
  'expenses',
  'attention',
  'operationalStatus',
  'trends',
] as const

export type ExecutiveSectionKey = typeof EXECUTIVE_SECTION_KEYS[number]
export type ExecutiveSectionReader = (context: ExecutiveReaderContext) => Promise<unknown>
export type ExecutiveSectionReaders = Partial<Record<ExecutiveSectionKey, ExecutiveSectionReader>>

export interface ExecutiveReaderContext {
  actor: AdminActor
  generatedAt: string
  period: ExecutivePeriod
  currency: string | null
  attentionScopes: readonly ('financial' | 'operations' | 'support')[]
}

export interface ExecutiveDashboardResponse {
  generatedAt: string
  period: ExecutivePeriod
  coverage?: ExecutiveSectionResult<unknown>
  businessPulse?: ExecutiveSectionResult<unknown>
  growth?: ExecutiveSectionResult<unknown>
  acquisition?: ExecutiveSectionResult<unknown>
  liabilities?: ExecutiveSectionResult<unknown>
  withdrawals?: ExecutiveSectionResult<unknown>
  expenses?: ExecutiveSectionResult<unknown>
  attention?: ExecutiveSectionResult<unknown>
  operationalStatus?: ExecutiveSectionResult<unknown>
  trends?: ExecutiveSectionResult<unknown>
}

export class ExecutiveDashboardUnavailableError extends Error {
  constructor() {
    super('executive_dashboard_unavailable')
    this.name = 'ExecutiveDashboardUnavailableError'
  }
}

const DAY_MS = 86_400_000
const MAX_RANGE_MS = 366 * DAY_MS
const CURRENCY = /^[A-Z]{3}$/
const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.(\d+))?$/

function utcDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
}

function addDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * DAY_MS)
}

function previousYearEquivalent(value: Date): Date {
  const year = value.getUTCFullYear() - 1
  const month = value.getUTCMonth()
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(
    year,
    month,
    Math.min(value.getUTCDate(), lastDay),
    value.getUTCHours(),
    value.getUTCMinutes(),
    value.getUTCSeconds(),
    value.getUTCMilliseconds(),
  ))
}

function iso(value: Date): string {
  return value.toISOString()
}

export function parseExecutiveDashboardRequest(url: URL): ExecutiveDashboardRequest | null {
  const allowed = new Set(['preset', 'currency'])
  if ([...url.searchParams.keys()].some((key) => !allowed.has(key))) return null
  if ([...allowed].some((key) => url.searchParams.getAll(key).length > 1)) return null
  const rawPreset = url.searchParams.get('preset') ?? 'last_30_days'
  if (!(EXECUTIVE_PRESETS as readonly string[]).includes(rawPreset)) return null
  const rawCurrency = url.searchParams.get('currency')
  if (rawCurrency !== null && !CURRENCY.test(rawCurrency)) return null
  return { preset: rawPreset as ExecutivePreset, currency: rawCurrency }
}

export function resolveExecutivePeriod(preset: ExecutivePreset, referenceTime = new Date()): ExecutivePeriod {
  if (Number.isNaN(referenceTime.getTime())) throw new Error('invalid_reference_time')
  const now = new Date(referenceTime.getTime())
  const today = utcDay(now)
  let start: Date
  let end: Date
  let previousStart: Date
  let previousEnd: Date
  let kind: ExecutivePeriodKind = 'CALENDAR'

  if (preset === 'today') {
    start = today
    end = now
    previousStart = addDays(today, -1)
    previousEnd = new Date(previousStart.getTime() + (end.getTime() - start.getTime()))
  } else if (preset === 'yesterday') {
    start = addDays(today, -1)
    end = today
    previousStart = addDays(today, -2)
    previousEnd = start
  } else if (preset === 'last_7_days' || preset === 'last_30_days') {
    kind = 'ROLLING'
    const days = preset === 'last_7_days' ? 7 : 30
    end = now
    start = new Date(now.getTime() - days * DAY_MS)
    previousEnd = start
    previousStart = new Date(start.getTime() - days * DAY_MS)
  } else if (preset === 'this_month') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    end = now
    previousStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    previousEnd = new Date(Math.min(start.getTime(), previousStart.getTime() + (end.getTime() - start.getTime())))
  } else if (preset === 'previous_month') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    previousStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1))
    previousEnd = start
  } else {
    start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1))
    end = now
    previousStart = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1))
    previousEnd = previousYearEquivalent(now)
  }

  if (end < start || end.getTime() - start.getTime() > MAX_RANGE_MS) throw new Error('invalid_executive_range')
  return {
    preset,
    kind,
    start: iso(start),
    end: iso(end),
    previousStart: iso(previousStart),
    previousEnd: iso(previousEnd),
    timezone: 'UTC',
  }
}

interface ParsedDecimal {
  integer: bigint
  scale: number
}

function parseDecimal(value: string): ParsedDecimal | null {
  const match = DECIMAL.exec(value)
  if (!match || (match[1]?.length ?? 0) > 18) return null
  const negative = value.startsWith('-')
  const unsigned = negative ? value.slice(1) : value
  const [whole, fraction = ''] = unsigned.split('.')
  const integer = BigInt(`${negative ? '-' : ''}${whole}${fraction}`)
  return { integer, scale: fraction.length }
}

function alignDecimal(value: ParsedDecimal, scale: number): bigint {
  return value.integer * (10n ** BigInt(scale - value.scale))
}

function formatDecimal(integer: bigint, scale: number): string {
  if (integer === 0n) return '0'
  const negative = integer < 0n
  const digits = (negative ? -integer : integer).toString().padStart(scale + 1, '0')
  if (scale === 0) return `${negative ? '-' : ''}${digits}`
  const whole = digits.slice(0, -scale)
  const fraction = digits.slice(-scale).replace(/0+$/, '')
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

function percentage(diff: bigint, previous: bigint): string {
  const precision = 6
  const sign = diff < 0n ? -1n : 1n
  const numerator = (diff < 0n ? -diff : diff) * 100n * (10n ** BigInt(precision))
  const denominator = previous < 0n ? -previous : previous
  let quotient = numerator / denominator
  if ((numerator % denominator) * 2n >= denominator) quotient += 1n
  return formatDecimal(sign * quotient, precision)
}

export interface ExactDecimalComparison {
  current: string | null
  previous: string | null
  absoluteChange: string | null
  percentageChange: string | null
  comparisonAvailable: boolean
  percentageAvailable: boolean
}

export function compareExactDecimals(currentValue: string | null | undefined, previousValue: string | null | undefined): ExactDecimalComparison {
  if (currentValue == null || previousValue == null) {
    return { current: currentValue ?? null, previous: previousValue ?? null, absoluteChange: null, percentageChange: null, comparisonAvailable: false, percentageAvailable: false }
  }
  const current = parseDecimal(currentValue)
  const previous = parseDecimal(previousValue)
  if (!current || !previous) {
    return { current: null, previous: null, absoluteChange: null, percentageChange: null, comparisonAvailable: false, percentageAvailable: false }
  }
  const scale = Math.max(current.scale, previous.scale)
  const currentInteger = alignDecimal(current, scale)
  const previousInteger = alignDecimal(previous, scale)
  const diff = currentInteger - previousInteger
  const crossesZero = (currentInteger < 0n && previousInteger > 0n) || (currentInteger > 0n && previousInteger < 0n)
  const percentageAvailable = previousInteger !== 0n && !crossesZero
  return {
    current: formatDecimal(currentInteger, scale),
    previous: formatDecimal(previousInteger, scale),
    absoluteChange: formatDecimal(diff, scale),
    percentageChange: percentageAvailable ? percentage(diff, previousInteger) : null,
    comparisonAvailable: true,
    percentageAvailable,
  }
}

export function addExactDecimals(...values:string[]):string {
  const parsed=values.map(parseDecimal)
  if(parsed.some(value=>value===null))throw new Error('invalid_exact_decimal')
  const decimals=parsed as ParsedDecimal[]
  const scale=Math.max(0,...decimals.map(value=>value.scale))
  return formatDecimal(decimals.reduce((sum,value)=>sum+alignDecimal(value,scale),0n),scale)
}

export function subtractExactDecimals(left:string,right:string):string {
  const parsedLeft=parseDecimal(left),parsedRight=parseDecimal(right)
  if(!parsedLeft||!parsedRight)throw new Error('invalid_exact_decimal')
  const scale=Math.max(parsedLeft.scale,parsedRight.scale)
  return formatDecimal(alignDecimal(parsedLeft,scale)-alignDecimal(parsedRight,scale),scale)
}

function attentionScopes(actor: AdminActor): ExecutiveReaderContext['attentionScopes'] {
  const scopes: Array<'financial' | 'operations' | 'support'> = []
  if (hasCapability(actor, 'exceptions_financial_view')) scopes.push('financial')
  if (hasCapability(actor, 'exceptions_operations_view')) scopes.push('operations')
  if (hasCapability(actor, 'exceptions_support_view')) scopes.push('support')
  return scopes
}

export function authorizedExecutiveSections(actor: AdminActor): ReadonlySet<ExecutiveSectionKey> {
  if (!hasCapability(actor, 'business_analytics_view')) return new Set()
  const sections = new Set<ExecutiveSectionKey>([
    'coverage', 'businessPulse', 'growth', 'acquisition', 'liabilities', 'withdrawals', 'expenses', 'trends',
  ])
  if (attentionScopes(actor).length > 0) sections.add('attention')
  if (actor.roles.includes('owner')) sections.add('operationalStatus')
  return sections
}

const FORBIDDEN_PAYLOAD_KEYS = new Set([
  'id', 'user_id', 'userid', 'customer_id', 'customerid', 'order_id', 'orderid',
  'visitor_hash', 'visitorhash', 'acquisition_token', 'acquisitiontoken', 'raw_token', 'rawtoken',
  'google_subject', 'googlesubject', 'telegram_subject', 'telegramsubject', 'provider_subject', 'providersubject',
  'payout_destination', 'payoutdestination', 'destination', 'raw_support_message', 'rawsupportmessage',
  'support_message', 'supportmessage', 'provider_payload', 'providerpayload', 'stack', 'sql',
])

export function isAggregateSafePayload(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value !== 'object') return true
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.every((item) => isAggregateSafePayload(item, seen))
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_PAYLOAD_KEYS.has(key.toLowerCase())) return false
    if (!isAggregateSafePayload(child, seen)) return false
  }
  return true
}

export async function orchestrateExecutiveSections(input: {
  actor: AdminActor
  request: ExecutiveDashboardRequest
  referenceTime?: Date
  readers?: ExecutiveSectionReaders
}): Promise<ExecutiveDashboardResponse> {
  const generatedAt = (input.referenceTime ?? new Date()).toISOString()
  const period = resolveExecutivePeriod(input.request.preset, new Date(generatedAt))
  const authorized = authorizedExecutiveSections(input.actor)
  const readers = input.readers ?? {}
  const scopes = attentionScopes(input.actor)
  const context: ExecutiveReaderContext = {
    actor: input.actor,
    generatedAt,
    period,
    currency: input.request.currency,
    attentionScopes: scopes,
  }
  const response: ExecutiveDashboardResponse = { generatedAt, period }
  const keys = EXECUTIVE_SECTION_KEYS.filter((key) => authorized.has(key))
  const settled = await Promise.allSettled(keys.map(async (key) => {
    const reader = readers[key]
    if (!reader) return [key, { status: 'not_implemented_yet', readAt: generatedAt }] as const
    const data = await reader(context)
    if (!isAggregateSafePayload(data)) {
      console.error(JSON.stringify({ event: 'executive_dashboard_unsafe_payload', section: key }))
      return [key, { status: 'temporarily_unavailable', readAt: generatedAt, errorCategory: 'unsafe_payload' }] as const
    }
    return [key, { status: 'available', readAt: generatedAt, data }] as const
  }))
  let available = 0
  let configured = 0
  settled.forEach((result, index) => {
    const key = keys[index]
    if (readers[key]) configured += 1
    if (result.status === 'fulfilled') {
      const [, section] = result.value
      if (section.status === 'available') available += 1
      Object.assign(response, { [key]: section })
    } else {
      console.error(JSON.stringify({ event: 'executive_dashboard_reader_failed', section: key }))
      Object.assign(response, { [key]: { status: 'temporarily_unavailable', readAt: generatedAt, errorCategory: 'reader_unavailable' } })
    }
  })
  if (configured > 0 && available === 0) throw new ExecutiveDashboardUnavailableError()
  return response
}

export async function getExecutiveDashboardFoundation(
  request: ExecutiveDashboardRequest,
  actor: AdminActor,
  referenceTime = new Date(),
): Promise<ExecutiveDashboardResponse> {
  return orchestrateExecutiveSections({
    actor,
    request,
    referenceTime,
    readers: {
      coverage: async ({ period, generatedAt }) => ({
        rangeStart: period.start,
        rangeEnd: period.end,
        timezone: period.timezone,
        generatedAt,
        implementationStage: 'foundation',
      }),
    },
  })
}

type BusinessAnalyticsData=Awaited<ReturnType<typeof getBusinessAnalytics>>
type TreasuryData=Awaited<ReturnType<typeof getTreasury>>
type FunnelData=Awaited<ReturnType<typeof getChannelFunnelAnalytics>>
type WithdrawalData=Awaited<ReturnType<typeof getCanonicalWithdrawalExecutiveSummary>>
type AttentionData=Awaited<ReturnType<typeof getExecutiveExceptionSummary>>

export interface ExecutiveDashboardEnv extends AdminReadEnv,ChannelFunnelEnv,ExceptionsReadEnv{
  MAIN_WORKER:ExceptionsReadEnv['MAIN_WORKER']&{
    getRuntimeHealthSnapshot():Promise<{
      generatedAt:string
      featureControls:{source:string;unavailable:boolean;disabledCount:number;pendingExpiryCount:number}
      emergencyOverrides:Array<{name:string;enabled:boolean;valid:boolean}>
      provider:unknown
      supportDelivery:unknown
    }>
  }
}

export interface ExecutiveDataDependencies{
  economics(start:string,end:string,env:AdminReadEnv):ReturnType<typeof getCanonicalTreasuryPeriodEconomics>
  business(period:AnalyticsPeriod,env:AdminReadEnv):Promise<BusinessAnalyticsData>
  treasury(period:AnalyticsPeriod,env:AdminReadEnv):Promise<TreasuryData>
  funnel(input:ChannelFunnelInput,env:ChannelFunnelEnv):Promise<FunnelData>
  paidCustomers(start:string,end:string,env:AdminReadEnv):Promise<number>
  withdrawals(start:string,end:string,referenceTime:string,env:AdminReadEnv):Promise<WithdrawalData>
  attention(visibility:ExceptionVisibility,env:ExceptionsReadEnv,now:number):Promise<AttentionData>
  customerTrend(start:string,end:string,granularity:'day'|'week',env:AdminReadEnv):ReturnType<typeof getChannelFunnelExecutiveTrend>
  economicsTrend(start:string,end:string,granularity:'day'|'week',currency:string,env:AdminReadEnv):ReturnType<typeof getCanonicalSettledEconomicsTrend>
  withdrawalTrend(start:string,end:string,granularity:'day'|'week',env:AdminReadEnv):ReturnType<typeof getCanonicalWithdrawalFlowTrend>
  runtime(env:ExecutiveDashboardEnv):ReturnType<ExecutiveDashboardEnv['MAIN_WORKER']['getRuntimeHealthSnapshot']>
}

const defaultExecutiveDependencies:ExecutiveDataDependencies={
  economics:(start,end,env)=>getCanonicalTreasuryPeriodEconomics(start,end,env),
  business:(period,env)=>getBusinessAnalytics(period,env),
  treasury:(period,env)=>getTreasury({period,currency:null},env),
  funnel:(input,env)=>getChannelFunnelAnalytics(input,env),
  paidCustomers:getChannelFunnelPaidCustomers,
  withdrawals:getCanonicalWithdrawalExecutiveSummary,
  attention:getExecutiveExceptionSummary,
  customerTrend:getChannelFunnelExecutiveTrend,
  economicsTrend:getCanonicalSettledEconomicsTrend,
  withdrawalTrend:getCanonicalWithdrawalFlowTrend,
  runtime:env=>env.MAIN_WORKER.getRuntimeHealthSnapshot(),
}

function executiveGranularity(period:ExecutivePeriod):'day'|'week'{
  return Date.parse(period.end)-Date.parse(period.start)<=45*DAY_MS?'day':'week'
}

function analyticsPeriod(period:ExecutivePeriod):AnalyticsPeriod{
  return {preset:'custom',start:period.start,end:period.end,previousStart:period.previousStart,previousEnd:period.previousEnd,
    granularity:executiveGranularity(period),timezone:'UTC'}
}

function funnelInput(period:AnalyticsPeriod):ChannelFunnelInput{
  return {period,view:'cohort',attribution:'first',entryChannel:null,source:null,medium:null,campaign:null,advancedDimension:null,page:1,limit:50}
}

function once<T>(factory:()=>Promise<T>):()=>Promise<T>{let promise:Promise<T>|undefined;return()=>promise??=factory()}
function limitConcurrentReads(maximum:number){
  let active=0
  const waiting:Array<()=>void>=[]
  return async function limited<T>(reader:()=>Promise<T>):Promise<T>{
    if(active>=maximum)await new Promise<void>(resolve=>waiting.push(resolve))
    else active+=1
    try{return await reader()}finally{const next=waiting.shift();if(next)next();else active-=1}
  }
}
function metricAvailable(data:unknown){return{status:'available' as const,data}}
function metricUnavailable(){return{status:'temporarily_unavailable' as const}}

export function mapSettledEconomics(current:Awaited<ReturnType<typeof getCanonicalTreasuryPeriodEconomics>>,previous:Awaited<ReturnType<typeof getCanonicalTreasuryPeriodEconomics>>){
  const currentMap=new Map(current.map(row=>[row.currency,row])),previousMap=new Map(previous.map(row=>[row.currency,row]))
  return [...new Set([...currentMap.keys(),...previousMap.keys()])].sort().map(currency=>{
    const c=currentMap.get(currency),p=previousMap.get(currency)
    const commissionCurrent=c?.grossProviderCommission??'0',commissionPrevious=p?.grossProviderCommission??'0'
    const cashbackCurrent=c?.customerCashbackCost??'0',cashbackPrevious=p?.customerCashbackCost??'0'
    const shareCurrent=c?.cashlyGrossShare??'0',sharePrevious=p?.cashlyGrossShare??'0'
    return{currency,
      settledCommission:{current:commissionCurrent,previous:commissionPrevious,comparison:compareExactDecimals(commissionCurrent,commissionPrevious)},
      settledCashbackCost:{current:cashbackCurrent,previous:cashbackPrevious,comparison:compareExactDecimals(cashbackCurrent,cashbackPrevious)},
      settledGrossShare:{current:shareCurrent,previous:sharePrevious,comparison:compareExactDecimals(shareCurrent,sharePrevious)}}
  })
}

function mapLiabilities(treasury:TreasuryData){
  return treasury.snapshot.map(row=>({currency:row.currency,confirmedUnfunded:row.settledWaitingFunding,available:row.availableLiability,
    reserved:row.reservedLiability,totalOutstanding:addExactDecimals(row.settledWaitingFunding,row.availableLiability,row.reservedLiability)}))
    .sort((a,b)=>a.currency.localeCompare(b.currency))
}

function exceptionVisibility(actor:AdminActor):ExceptionVisibility{
  return{financial:hasCapability(actor,'exceptions_financial_view'),operations:hasCapability(actor,'exceptions_operations_view'),support:hasCapability(actor,'exceptions_support_view')}
}

function sumCounts(items:Array<{signupCustomers:number}>,predicate:(item:any)=>boolean):number{
  return items.filter(predicate).reduce((sum,item)=>sum+item.signupCustomers,0)
}

function topDimension(items:FunnelData['channels']['items'],dimension:'source'|'campaign'):{value:string;customers:number}|null{
  const totals=new Map<string,number>()
  for(const item of items){const value=item[dimension];if(value==='unknown'||value==='unattributed'||value==='other')continue;totals.set(value,(totals.get(value)??0)+item.signupCustomers)}
  return [...totals].map(([value,customers])=>({value,customers})).sort((a,b)=>b.customers-a.customers||a.value.localeCompare(b.value))[0]??null
}

function operationalStatus(attention:AttentionData,runtime:Awaited<ReturnType<ExecutiveDataDependencies['runtime']>>|null){
  const urgent=attention.signals.filter(item=>item.severity==='urgent')
  const activeEmergency=runtime?.emergencyOverrides.filter(item=>item.enabled||!item.valid)??[]
  const causes=[...activeEmergency.map(item=>({severity:'urgent',label:item.name==='EMERGENCY_DISABLE_PROVIDER_SYNC'?'Provider synchronization emergency control is active':item.name==='EMERGENCY_DISABLE_WITHDRAWALS'?'Withdrawal emergency control is active':'An emergency control is active',count:1,drillDown:'/operations'})),
    ...attention.signals.slice(0,20).map(item=>({severity:item.severity,label:item.label,count:item.count,drillDown:item.drillDown}))]
  if(activeEmergency.length||urgent.length)return{value:'CRITICAL' as const,causes}
  if(!runtime||runtime.featureControls.unavailable)return{value:'UNAVAILABLE' as const,causes:[]}
  if(attention.summary.attention>0)return{value:'ATTENTION' as const,causes}
  return{value:'CLEAR' as const,causes:[]}
}

export function createExecutiveDashboardReaders(
  request:ExecutiveDashboardRequest,
  actor:AdminActor,
  env:ExecutiveDashboardEnv,
  referenceTime:Date,
  dependencies:ExecutiveDataDependencies=defaultExecutiveDependencies,
):ExecutiveSectionReaders{
  const period=resolveExecutivePeriod(request.preset,referenceTime),canonicalPeriod=analyticsPeriod(period),granularity=executiveGranularity(period)
  const limited=limitConcurrentReads(3)
  const economics=once(()=>limited(()=>Promise.all([dependencies.economics(period.start,period.end,env),dependencies.economics(period.previousStart,period.previousEnd,env)])))
  const business=once(()=>limited(()=>dependencies.business(canonicalPeriod,env)))
  const treasury=once(()=>limited(()=>dependencies.treasury(canonicalPeriod,env)))
  const funnel=once(()=>limited(()=>dependencies.funnel(funnelInput(canonicalPeriod),env)))
  const withdrawal=once(()=>limited(()=>dependencies.withdrawals(period.start,period.end,referenceTime.toISOString(),env)))
  const paidCustomers=once(()=>limited(()=>Promise.all([dependencies.paidCustomers(period.start,period.end,env),dependencies.paidCustomers(period.previousStart,period.previousEnd,env)])))
  const attention=once(()=>limited(()=>dependencies.attention(exceptionVisibility(actor),env,referenceTime.getTime())))
  const runtime=once(()=>limited(()=>dependencies.runtime(env)))

  const readers:ExecutiveSectionReaders={
    coverage:async()=>({rangeStart:period.start,rangeEnd:period.end,timezone:'UTC',acquisitionTrackingEnabled:env.ACQUISITION_TRACKING_ENABLED==='true',historicalAttribution:'pre_enablement_unattributed'}),
    businessPulse:async()=>{
      const [economicsResult,businessResult,treasuryResult,withdrawalResult,paidCustomerResult,attentionResult]=await Promise.allSettled([economics(),business(),treasury(),withdrawal(),paidCustomers(),attention()])
      const settled=economicsResult.status==='fulfilled'?metricAvailable(mapSettledEconomics(...economicsResult.value)):metricUnavailable()
      const expenses=businessResult.status==='fulfilled'?metricAvailable({semantic:'PERIOD_FLOW',currency:'USD',current:businessResult.value.kpis.operatingExpenses.value,previous:businessResult.value.kpis.operatingExpenses.previous,comparison:compareExactDecimals(businessResult.value.kpis.operatingExpenses.value,businessResult.value.kpis.operatingExpenses.previous),drillDown:'/analytics?tab=expenses'}):metricUnavailable()
      const newCustomers=businessResult.status==='fulfilled'?metricAvailable({semantic:'PERIOD_FLOW',current:String(businessResult.value.kpis.newUsers.value),previous:String(businessResult.value.kpis.newUsers.previous),comparison:compareExactDecimals(String(businessResult.value.kpis.newUsers.value),String(businessResult.value.kpis.newUsers.previous)),drillDown:'/analytics?tab=growth'}):metricUnavailable()
      const paidCustomersMetric=paidCustomerResult.status==='fulfilled'?metricAvailable({semantic:'PERIOD_FLOW',current:String(paidCustomerResult.value[0]),previous:String(paidCustomerResult.value[1]),comparison:compareExactDecimals(String(paidCustomerResult.value[0]),String(paidCustomerResult.value[1])),drillDown:'/analytics?tab=acquisition-funnel'}):metricUnavailable()
      return{settledEconomics:settled,recordedExpenses:expenses,
        currentCashbackLiability:treasuryResult.status==='fulfilled'?metricAvailable({semantic:'CURRENT_SNAPSHOT',byCurrency:mapLiabilities(treasuryResult.value),drillDown:'/treasury'}):metricUnavailable(),
        pendingWithdrawals:withdrawalResult.status==='fulfilled'?metricAvailable({semantic:'CURRENT_SNAPSHOT',currency:'USD',requestedCount:withdrawalResult.value.requestedCount,requestedAmount:withdrawalResult.value.requestedUsd,processingCount:withdrawalResult.value.processingCount,processingAmount:withdrawalResult.value.processingUsd,combinedCount:withdrawalResult.value.requestedCount+withdrawalResult.value.processingCount,combinedAmount:addExactDecimals(withdrawalResult.value.requestedUsd,withdrawalResult.value.processingUsd),drillDown:'/withdrawals'}):metricUnavailable(),
        newCustomers,customersPaidThisPeriod:paidCustomersMetric,
        needsAttention:attentionResult.status==='fulfilled'?metricAvailable({semantic:'CURRENT_SNAPSHOT',critical:attentionResult.value.summary.critical,attention:attentionResult.value.summary.attention,drillDown:'/exceptions'}):metricUnavailable(),
        descriptions:{settledCommission:'Commission recorded when cashback settled. This is not confirmed cash received.',settledGrossShare:'Settlement-basis provider commission less stored customer cashback over the same settled population.'}}
    },
    growth:async()=>{const phase=await funnel();const activity=new Map(phase.activity.map(item=>[item.key,item]));const paid=phase.funnel.find(item=>item.key==='withdrawal_paid');return{
      eventActivity:{semantic:'PERIOD_FLOW',newCustomers:activity.get('signup')?.customerCount??null,orderAddedCustomers:activity.get('order_added')?.customerCount??null,verifiedCustomers:activity.get('verified')?.customerCount??null,availableCashbackCustomers:activity.get('available')?.customerCount??null,paidCustomers:activity.get('withdrawal_paid')?.customerCount??null},
      signupCohort:{semantic:'PERIOD_FLOW',signupCustomers:phase.funnel.find(item=>item.key==='signup')?.customerCount??null,paidCustomers:paid?.customerCount??null,signupToPaidRatePercent:paid?.overallRatePercent??null,maturityWarning:phase.notes[0]},
      drillDown:'/analytics?tab=acquisition-funnel'}},
    acquisition:async()=>{const phase=await funnel();const items=phase.channels.items,complete=phase.channels.total<=items.length
      const exactBreakdown=complete&&!items.some(item=>item.entryChannel==='other'&&item.source==='other'&&item.medium==='other'&&item.campaign==='other')
      const includesCollectionNow=period.end===referenceTime.toISOString()
      const state=!phase.coverage.acquisitionTrackingEnabled?'collection_disabled':items.length?'active_with_historical_unknown':includesCollectionNow?'active_no_qualifying_data_with_historical_gap':'historical_coverage_unknown'
      const shopper=phase.activity.find(item=>item.key==='shopper');return{semantic:'PERIOD_FLOW',collectionEnabled:phase.coverage.acquisitionTrackingEnabled,coverageState:state,coverageMessage:phase.coverage.message,coverageStartKnown:false,aggregationComplete:exactBreakdown,
        attributedNewCustomers:exactBreakdown?sumCounts(items,item=>item.source!=='unknown'):null,topSource:exactBreakdown?topDimension(items,'source'):null,topCampaign:exactBreakdown?topDimension(items,'campaign'):null,
        webAcquisitionCustomers:exactBreakdown?sumCounts(items,item=>item.entryChannel==='web'):null,telegramAcquisitionCustomers:exactBreakdown?sumCounts(items,item=>item.entryChannel==='telegram'):null,
        shoppingOfferGenerated:shopper?.availability==='available'?shopper.eventCount:null,noData:items.length===0&&(shopper?.eventCount??0)===0,drillDown:'/analytics?tab=acquisition-funnel'}},
    liabilities:async()=>({semantic:'CURRENT_SNAPSHOT',byCurrency:mapLiabilities(await treasury()),historicalPaidCashback:{status:'unavailable',reason:'canonical_period_paid_cashback_not_available'},drillDown:'/treasury'}),
    withdrawals:async()=>({semantic:'CURRENT_SNAPSHOT',currency:'USD',...(await withdrawal()),drillDown:'/withdrawals'}),
    expenses:async()=>{const [data,economicsResult]=await Promise.all([business(),economics().then(value=>value,()=>null)]);const usd=economicsResult?.[0].find(row=>row.currency==='USD');const recorded=data.kpis.operatingExpenses,marketing=data.kpis.marketingExpenses
      const payoutFees=data.expenses.byCategory.find(row=>row.code==='payout_fees')?.amountUsd??'0'
      const operatingExpenses=subtractExactDecimals(subtractExactDecimals(recorded.value,marketing.value),payoutFees)
      const contribution=usd?{status:'available',semantic:'PERIOD_FLOW',currency:'USD',current:subtractExactDecimals(usd.cashlyGrossShare,recorded.value),previous:subtractExactDecimals(economicsResult?.[1].find(row=>row.currency==='USD')?.cashlyGrossShare??'0',recorded.previous),description:'Settlement-based business share less recorded period expenses; not realized profit.'}:economicsResult?{status:'unavailable',reason:'no_usd_settled_economics'}:{status:'temporarily_unavailable',reason:'settled_economics_unavailable'}
      if(contribution.status==='available')Object.assign(contribution,{comparison:compareExactDecimals(contribution.current,contribution.previous)})
      return{semantic:'PERIOD_FLOW',currency:'USD',recordedExpenses:{current:recorded.value,previous:recorded.previous,comparison:compareExactDecimals(recorded.value,recorded.previous)},marketingSpend:{current:marketing.value,previous:marketing.previous,comparison:compareExactDecimals(marketing.value,marketing.previous)},operatingExpenses:{amount:operatingExpenses,definition:'active_expenses_excluding_marketing_and_payout_fees'},payoutFees,byCategory:data.expenses.byCategory,contribution,drillDown:'/analytics?tab=expenses'}},
    attention:async()=>({semantic:'CURRENT_SNAPSHOT',...(await attention()),drillDown:'/exceptions'}),
    trends:async()=>{const [customerResult,withdrawalResult,economicsResult]=await Promise.allSettled([limited(()=>dependencies.customerTrend(period.start,period.end,granularity,env)),limited(()=>dependencies.withdrawalTrend(period.start,period.end,granularity,env)),economics()]);let settled:unknown={status:'temporarily_unavailable'}
      if(economicsResult.status==='fulfilled'){const currencies=economicsResult.value[0].map(row=>row.currency).sort(),selected=request.currency??currencies[0]??null;settled=selected&&currencies.includes(selected)?await limited(()=>dependencies.economicsTrend(period.start,period.end,granularity,selected,env)).then(points=>({status:'available',currency:selected,availableCurrencies:currencies,points}),()=>({status:'temporarily_unavailable',availableCurrencies:currencies})):({status:'unavailable',availableCurrencies:currencies,reason:selected?'currency_not_available':'no_settled_economics'})}
      return{granularity,customerProgression:customerResult.status==='fulfilled'?{status:'available',semantic:'PERIOD_FLOW',points:customerResult.value}:{status:'temporarily_unavailable'},settledEconomics:settled,withdrawalFlow:withdrawalResult.status==='fulfilled'?{status:'available',semantic:'PERIOD_FLOW',currency:'USD',points:withdrawalResult.value}:{status:'temporarily_unavailable'}}},
  }
  if(actor.roles.includes('owner'))readers.operationalStatus=async()=>{const exceptionData=await attention();const runtimeResult=await runtime().then(value=>value,()=>null);return{semantic:'CURRENT_SNAPSHOT',...operationalStatus(exceptionData,runtimeResult),drillDown:'/exceptions'}}
  return readers
}

export async function getExecutiveDashboardData(request:ExecutiveDashboardRequest,actor:AdminActor,env:ExecutiveDashboardEnv,referenceTime=new Date(),dependencies:ExecutiveDataDependencies=defaultExecutiveDependencies){
  const response=await orchestrateExecutiveSections({actor,request,referenceTime,readers:createExecutiveDashboardReaders(request,actor,env,referenceTime,dependencies)})
  if(!(['growth','acquisition','liabilities','withdrawals','expenses','attention'] as const).some(key=>response[key]?.status==='available')){
    const pulse=response.businessPulse
    const values=pulse?.data&&typeof pulse.data==='object'?Object.values(pulse.data):[]
    const trendValues=response.trends?.data&&typeof response.trends.data==='object'?Object.values(response.trends.data):[]
    if(![...values,...trendValues].some(value=>value&&typeof value==='object'&&'status'in value&&value.status==='available')){
      throw new ExecutiveDashboardUnavailableError()
    }
  }
  return response
}
