import { count, sql } from 'drizzle-orm'
import {
  getAffiliateOrders,
  listAffiliateOrders,
  type AffiliateOrder as AliExpressAffiliateOrder,
  type AffiliateOrderStatus,
  type AffiliateOrderTimeType,
  type ListAffiliateOrdersRequest,
} from '../aliexpress/affiliate-orders'
import type { AliExpressEnv } from '../aliexpress/client'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  affiliateOrders,
  type NewAffiliateOrder,
} from '../db/schema'

const ORDER_PAGE_SIZE = 50
const MAX_LOOKBACK_HOURS = 24 * 365
const MAX_INVALID_LOOKBACK_DAYS = 3650

export const DEFAULT_ALIEXPRESS_ORDER_LOOKBACK_HOURS = 72
export const DEFAULT_ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS = 168
export const DEFAULT_ALIEXPRESS_INVALID_LOOKBACK_DAYS = 180

export type OrderSyncEnv = AliExpressEnv &
  DatabaseEnv & {
    ALIEXPRESS_ORDER_LOOKBACK_HOURS?: string
    ALIEXPRESS_LIFECYCLE_LOOKBACK_HOURS?: string
    ALIEXPRESS_INVALID_LOOKBACK_DAYS?: string
  }

export interface OrderSyncResult {
  aliExpressCallSuccessful: boolean
  recordsFetched: number
  eligibleRecords: number
  recordsUpserted: number
  rowCountAfterSync: number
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
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return value
  }

  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const integerValue = Number(value)
    return Number.isSafeInteger(integerValue) ? integerValue : null
  }

  return null
}

function optionalDecimal(value: unknown): string | null {
  if (typeof value === 'string') {
    const decimalValue = value.trim()
    return decimalValue.length > 0 ? decimalValue : null
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }

  return null
}

function mapAffiliateOrder(
  order: AliExpressAffiliateOrder,
  lastSyncedAt: Date,
): NewAffiliateOrder {
  return {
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
    paidAmount: optionalDecimal(order.paid_amount),
    commissionRate: optionalString(order.commission_rate),
    estimatedPaidCommission: optionalDecimal(
      order.estimated_paid_commission,
    ),
    estimatedFinishedCommission: optionalDecimal(
      order.estimated_finished_commission,
    ),
    finishedAmount: optionalDecimal(order.finished_amount),
    paidTime: optionalString(order.paid_time),
    finishedTime: optionalString(order.finished_time),
    completedSettlementTime: optionalString(
      order.completed_settlement_time,
    ),
    createdTime: optionalString(order.created_time),
    lastSyncedAt,
  }
}

const excluded = (column: { name: string }) =>
  sql.raw(`excluded.${column.name}`)
const coalescedExcluded = (column: { name: string }) =>
  sql`coalesce(${excluded(column)}, ${column})`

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
        if (
          order.tracking_id !== 'bot' ||
          order.ship_to_country !== 'DZ'
        ) {
          continue
        }

        eligibleRecords += 1
        const mappedOrder = mapAffiliateOrder(order, syncTime)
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
  const db = createDatabase(env)
  const eligibleOrders = [...fetched.eligibleBySubOrderId.values()]
  let recordsUpserted = 0

  if (eligibleOrders.length > 0) {
    const upserted = await db
      .insert(affiliateOrders)
      .values(eligibleOrders)
      .onConflictDoUpdate({
        target: affiliateOrders.subOrderId,
        set: {
          orderId: excluded(affiliateOrders.orderId),
          trackingId: coalescedExcluded(affiliateOrders.trackingId),
          orderPlatform: coalescedExcluded(
            affiliateOrders.orderPlatform,
          ),
          shipToCountry: coalescedExcluded(
            affiliateOrders.shipToCountry,
          ),
          orderStatus: excluded(affiliateOrders.orderStatus),
          productId: coalescedExcluded(affiliateOrders.productId),
          productTitle: coalescedExcluded(
            affiliateOrders.productTitle,
          ),
          productCount: coalescedExcluded(
            affiliateOrders.productCount,
          ),
          settledCurrency: coalescedExcluded(
            affiliateOrders.settledCurrency,
          ),
          paidAmount: coalescedExcluded(affiliateOrders.paidAmount),
          commissionRate: coalescedExcluded(
            affiliateOrders.commissionRate,
          ),
          estimatedPaidCommission: coalescedExcluded(
            affiliateOrders.estimatedPaidCommission,
          ),
          estimatedFinishedCommission: coalescedExcluded(
            affiliateOrders.estimatedFinishedCommission,
          ),
          finishedAmount: coalescedExcluded(
            affiliateOrders.finishedAmount,
          ),
          paidTime: coalescedExcluded(affiliateOrders.paidTime),
          finishedTime: coalescedExcluded(
            affiliateOrders.finishedTime,
          ),
          completedSettlementTime: coalescedExcluded(
            affiliateOrders.completedSettlementTime,
          ),
          createdTime: coalescedExcluded(affiliateOrders.createdTime),
          lastSyncedAt: excluded(affiliateOrders.lastSyncedAt),
        },
      })
      .returning({ subOrderId: affiliateOrders.subOrderId })

    recordsUpserted = upserted.length
  }

  const [countResult] = await db
    .select({ rowCount: count() })
    .from(affiliateOrders)

  return {
    aliExpressCallSuccessful: true,
    recordsFetched: fetched.recordsFetched,
    eligibleRecords: fetched.eligibleRecords,
    recordsUpserted,
    rowCountAfterSync: countResult?.rowCount ?? 0,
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
