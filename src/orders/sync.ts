import {
  getAffiliateOrders,
  listAffiliateOrders,
  type AffiliateOrder as AliExpressAffiliateOrder,
  type AffiliateOrderStatus,
  type AffiliateOrderTimeType,
  type ListAffiliateOrdersRequest,
} from '../aliexpress/affiliate-orders'
import type { AliExpressEnv } from '../aliexpress/client'
import type { CashbackBusinessEnv } from '../cashback/config'
import type { DatabaseEnv } from '../db/client'
import type { NewAffiliateOrder } from '../db/schema'
import {
  reconcileNormalizedParentOrders,
  type OrderReconciliationResult,
} from './reconciliation'
import { isProviderSupportedDestinationCountry } from '../countries/catalog'

const ORDER_PAGE_SIZE = 50
const MAX_LOOKBACK_HOURS = 24 * 365
const MAX_INVALID_LOOKBACK_DAYS = 3650

export const DEFAULT_ALIEXPRESS_ORDER_LOOKBACK_HOURS = 72
export const DEFAULT_ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS = 168
export const DEFAULT_ALIEXPRESS_INVALID_LOOKBACK_DAYS = 180

export type OrderSyncEnv = AliExpressEnv & CashbackBusinessEnv &
  DatabaseEnv & {
    ALIEXPRESS_ORDER_LOOKBACK_HOURS?: string
    ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS?: string
    ALIEXPRESS_INVALID_LOOKBACK_DAYS?: string
    ALIEXPRESS_TRACKING_ID?: string
    ALIEXPRESS_SHIP_TO_COUNTRY?: string
  }

export interface OrderSyncResult {
  aliExpressCallSuccessful: boolean
  recordsFetched: number
  eligibleRecords: number
  recordsUpserted: number
  reconciliation: {
    claimsResolvedToPending: number
    claimsCancelled: number
    itemsCreated: number
    itemsSettled: number
    itemsCancelled: number
    itemsReversed: number
    settlementIssues: number
    warnings: number
  }
}

export interface OrderSyncQuery {
  status: AffiliateOrderStatus
  timeType: AffiliateOrderTimeType
  lookbackHours: number
}

export interface OrderSyncDependencies {
  listOrders: typeof listAffiliateOrders
}

const defaultDependencies: OrderSyncDependencies = {
  listOrders: listAffiliateOrders,
}

function parsePositiveInteger(
  value: string | undefined,
  defaultValue: number,
  variableName: string,
  maximum: number,
): number {
  if (value === undefined || value.trim() === '') {
    return defaultValue
  }

  const normalizedValue = value.trim()
  if (!/^[1-9]\d*$/.test(normalizedValue)) {
    throw new Error(`${variableName} must be a positive integer.`)
  }

  const parsedValue = Number(normalizedValue)
  if (!Number.isSafeInteger(parsedValue) || parsedValue > maximum) {
    throw new Error(`${variableName} is outside the supported range.`)
  }

  return parsedValue
}

export function getAliExpressOrderLookbackHours(
  env: OrderSyncEnv,
): number {
  return parsePositiveInteger(
    env.ALIEXPRESS_ORDER_LOOKBACK_HOURS,
    DEFAULT_ALIEXPRESS_ORDER_LOOKBACK_HOURS,
    'ALIEXPRESS_ORDER_LOOKBACK_HOURS',
    MAX_LOOKBACK_HOURS,
  )
}

export function getAliExpressLifecycleLookbackHours(
  env: OrderSyncEnv,
): number {
  return parsePositiveInteger(
    env.ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS,
    DEFAULT_ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS,
    'ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS',
    MAX_LOOKBACK_HOURS,
  )
}

export function getAliExpressInvalidLookbackDays(
  env: OrderSyncEnv,
): number {
  return parsePositiveInteger(
    env.ALIEXPRESS_INVALID_LOOKBACK_DAYS,
    DEFAULT_ALIEXPRESS_INVALID_LOOKBACK_DAYS,
    'ALIEXPRESS_INVALID_LOOKBACK_DAYS',
    MAX_INVALID_LOOKBACK_DAYS,
  )
}

function formatPacificDateTime(date: Date): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, value]),
  )

  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null
  }

  const stringValue = String(value).trim()
  return stringValue.length > 0 ? stringValue : null
}

function requiredString(value: unknown, fieldName: string): string {
  const stringValue = optionalString(value)

  if (!stringValue) {
    throw new Error(
      `Eligible AliExpress order is missing required field ${fieldName}.`,
    )
  }

  return stringValue
}

function optionalInteger(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value
  }

  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const integerValue = Number(value)
    if (Number.isSafeInteger(integerValue)) return integerValue
  }
  throw new Error('AliExpress order contains an invalid product count.')
}

function optionalDecimal(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  const decimalValue = typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
  if (!/^(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?$/.test(decimalValue)) {
    throw new Error('AliExpress order contains an invalid exact decimal.')
  }
  return decimalValue
}

function minorIntegerToMajor(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('AliExpress monetary minor units must be a safe non-negative integer.')
  }
  const digits = BigInt(value).toString().padStart(3, '0')
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`
    .replace(/0+$/, '')
    .replace(/\.$/, '') || '0'
}

// The live AliExpress order API emits monetary JSON numbers as minor currency
// units. Exact decimal strings are already normalized major-unit observations
// used by reconciliation/import boundaries and must not be scaled again.
export function optionalProviderMoney(value: unknown): string | null {
  if (typeof value === 'number') return minorIntegerToMajor(value)
  return optionalDecimal(value)
}

export function normalizeAffiliateOrderObservation(
  order: AliExpressAffiliateOrder,
  lastSyncedAt: Date,
): NewAffiliateOrder {
  const normalized = {
    subOrderId: requiredString(order.sub_order_id, 'sub_order_id'),
    orderId: requiredString(order.order_id, 'order_id'),
    trackingId: optionalString(order.tracking_id),
    orderPlatform: optionalString(order.order_platform),
    shipToCountry: optionalString(order.ship_to_country),
    orderStatus: requiredString(order.order_status, 'order_status'),
    productId: optionalString(order.product_id),
    productTitle: optionalString(order.product_title),
    productCount: optionalInteger(order.product_count),
    settledCurrency: optionalString(order.settled_currency),
    paidAmount: optionalProviderMoney(order.paid_amount),
    commissionRate: optionalString(order.commission_rate),
    estimatedPaidCommission: optionalProviderMoney(
      order.estimated_paid_commission,
    ),
    estimatedFinishedCommission: optionalProviderMoney(
      order.estimated_finished_commission,
    ),
    finishedAmount: optionalProviderMoney(order.finished_amount),
    paidTime: optionalString(order.paid_time),
    finishedTime: optionalString(order.finished_time),
    completedSettlementTime: optionalString(
      order.completed_settlement_time,
    ),
    createdTime: optionalString(order.created_time),
    lastSyncedAt,
  }
  if (!['Payment Completed', 'Buyer Confirmed Receipt', 'Completed Settlement', 'Invalid'].includes(normalized.orderStatus)
    || (normalized.productTitle?.length ?? 0) > 1000
    || (normalized.productId?.length ?? 0) > 128
    || (normalized.orderPlatform?.length ?? 0) > 64
    || (normalized.settledCurrency?.length ?? 0) > 12
    || (normalized.commissionRate?.length ?? 0) > 64) {
    throw new Error('AliExpress order contains an unsupported structure or state.')
  }
  return normalized
}

async function fetchEligibleOrders(
  env: OrderSyncEnv,
  queries: readonly OrderSyncQuery[],
  syncTime: Date,
  dependencies: OrderSyncDependencies,
): Promise<{
  recordsFetched: number
  eligibleRecords: number
  eligibleBySubOrderId: Map<string, NewAffiliateOrder>
}> {
  const eligibleBySubOrderId = new Map<string, NewAffiliateOrder>()
  let recordsFetched = 0
  let eligibleRecords = 0

  for (const query of queries) {
    const startTime = new Date(
      syncTime.getTime() - query.lookbackHours * 60 * 60 * 1000,
    )
    let pageNo = 1

    while (true) {
      const request: ListAffiliateOrdersRequest = {
        startTime: formatPacificDateTime(startTime),
        endTime: formatPacificDateTime(syncTime),
        timeType: query.timeType,
        status: query.status,
        pageNo,
        pageSize: ORDER_PAGE_SIZE,
      }
      const { data } = await dependencies.listOrders(env, request)
      const response =
        data.aliexpress_affiliate_order_list_response?.resp_result
      const responseCode = String(
        response?.resp_code ??
          data.code ??
          data.error_response?.code ??
          '',
      )

      if (responseCode === '405') {
        break
      }

      if (responseCode !== '200') {
        throw new Error('AliExpress order synchronization failed.')
      }

      const orders = getAffiliateOrders(data)
      recordsFetched += orders.length

      for (const order of orders) {
        const expectedTrackingId = env.ALIEXPRESS_TRACKING_ID?.trim() || 'bot'
        if (order.tracking_id !== expectedTrackingId
          || !isProviderSupportedDestinationCountry(order.ship_to_country)) {
          continue
        }

        eligibleRecords += 1
        const mappedOrder = normalizeAffiliateOrderObservation(order, syncTime)
        eligibleBySubOrderId.set(mappedOrder.subOrderId, mappedOrder)
      }

      const totalPages = Number(response?.result?.total_page_no)
      const hasAnotherPage = Number.isFinite(totalPages)
        ? pageNo < totalPages
        : orders.length === ORDER_PAGE_SIZE

      if (!hasAnotherPage) {
        break
      }

      pageNo += 1
    }
  }

  return { recordsFetched, eligibleRecords, eligibleBySubOrderId }
}

export async function syncAffiliateOrderQueries(
  env: OrderSyncEnv,
  queries: readonly OrderSyncQuery[],
  dependencies: OrderSyncDependencies = defaultDependencies,
): Promise<OrderSyncResult> {
  if (queries.length === 0) {
    throw new Error('At least one AliExpress order query is required.')
  }

  const syncTime = new Date()
  const fetched = await fetchEligibleOrders(
    env,
    queries,
    syncTime,
    dependencies,
  )
  const eligibleOrders = [...fetched.eligibleBySubOrderId.values()]
  let recordsUpserted = 0
  const reconciliation = {
    claimsResolvedToPending: 0,
    claimsCancelled: 0,
    itemsCreated: 0,
    itemsSettled: 0,
    itemsCancelled: 0,
    itemsReversed: 0,
    settlementIssues: 0,
    warnings: 0,
  }

  if (eligibleOrders.length > 0) {
    const byParent = new Map<string, NewAffiliateOrder[]>()
    for (const order of eligibleOrders) {
      const siblings = byParent.get(order.orderId) ?? []
      siblings.push(order)
      byParent.set(order.orderId, siblings)
    }
    for (const [parentOrderId, siblings] of byParent) {
      const result: OrderReconciliationResult = await reconcileNormalizedParentOrders(
        parentOrderId, siblings, syncTime, env, 'scheduled',
      )
      recordsUpserted += result.changedOrderCount
      reconciliation.claimsResolvedToPending +=
        result.claimBefore === 'awaiting_order' && result.claimAfter === 'pending' ? 1 : 0
      reconciliation.claimsCancelled +=
        result.claimBefore !== 'cancelled' && result.claimAfter === 'cancelled' ? 1 : 0
      reconciliation.itemsCreated += result.itemsCreated
      reconciliation.itemsSettled += result.itemsSettled
      reconciliation.itemsCancelled += result.itemsCancelled
      reconciliation.itemsReversed += result.itemsReversed
      reconciliation.settlementIssues += result.settlementIssues
      reconciliation.warnings += result.warnings.length
    }
  }

  return {
    aliExpressCallSuccessful: true,
    recordsFetched: fetched.recordsFetched,
    eligibleRecords: fetched.eligibleRecords,
    recordsUpserted,
    reconciliation,
  }
}

export function syncPaymentCompletedOrders(
  env: OrderSyncEnv,
  dependencies?: OrderSyncDependencies,
): Promise<OrderSyncResult> {
  return syncAffiliateOrderQueries(
    env,
    [
      {
        status: 'Payment Completed',
        timeType: 'Payment Completed Time',
        lookbackHours: getAliExpressOrderLookbackHours(env),
      },
    ],
    dependencies,
  )
}

export function syncBuyerConfirmedReceiptOrders(
  env: OrderSyncEnv,
  dependencies?: OrderSyncDependencies,
): Promise<OrderSyncResult> {
  return syncAffiliateOrderQueries(
    env,
    [
      {
        status: 'Buyer Confirmed Receipt',
        timeType: 'Buyer Confirmed Receipt Time',
        lookbackHours: getAliExpressLifecycleLookbackHours(env),
      },
    ],
    dependencies,
  )
}

export function syncCompletedSettlementOrders(
  env: OrderSyncEnv,
  dependencies?: OrderSyncDependencies,
): Promise<OrderSyncResult> {
  return syncAffiliateOrderQueries(
    env,
    [
      {
        status: 'Completed Settlement',
        timeType: 'Completed Settlement Time',
        lookbackHours: getAliExpressLifecycleLookbackHours(env),
      },
    ],
    dependencies,
  )
}

export function syncLifecycleOrders(
  env: OrderSyncEnv,
  dependencies?: OrderSyncDependencies,
): Promise<OrderSyncResult> {
  const lifecycleLookbackHours =
    getAliExpressLifecycleLookbackHours(env)

  return syncAffiliateOrderQueries(
    env,
    [
      {
        status: 'Buyer Confirmed Receipt',
        timeType: 'Buyer Confirmed Receipt Time',
        lookbackHours: lifecycleLookbackHours,
      },
      {
        status: 'Completed Settlement',
        timeType: 'Completed Settlement Time',
        lookbackHours: lifecycleLookbackHours,
      },
    ],
    dependencies,
  )
}

export function syncInvalidOrders(
  env: OrderSyncEnv,
  dependencies?: OrderSyncDependencies,
): Promise<OrderSyncResult> {
  return syncAffiliateOrderQueries(
    env,
    [
      {
        status: 'Invalid',
        timeType: 'Payment Completed Time',
        lookbackHours: getAliExpressInvalidLookbackDays(env) * 24,
      },
    ],
    dependencies,
  )
}

export const syncAffiliateOrders = syncPaymentCompletedOrders
