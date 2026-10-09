import {
  getAffiliateOrderDetails,
  type AffiliateOrderGetResponse,
} from '../../src/aliexpress/affiliate-orders'
import { AliExpressClientError } from '../../src/aliexpress/client'
import { getCashbackBusinessConfig, type CashbackBusinessEnv } from '../../src/cashback/config'
import { normalizeAffiliateOrderObservation } from '../../src/orders/sync'
import type { NewAffiliateOrder } from '../../src/db/schema'
import { isProviderSupportedDestinationCountry } from '../../src/countries/catalog'
import { validateIdempotencyKey, validateReason } from './action-security'
import {
  completeOrderResync,
  completeOrderResyncFailure,
  prepareOrderResync,
  type CompletedOrderResync,
  type OrderResyncOutcome,
} from './order-resync-action'
import type { AdminActionDatabaseEnv } from './action-db'

interface MainWorkerProviderBinding {
  fetchAliExpressOrderById(orderId: string): Promise<AffiliateOrderGetResponse>
}

export type OrderResyncEnv = AdminActionDatabaseEnv & CashbackBusinessEnv & {
  ALIEXPRESS_TRACKING_ID?: string
  ALIEXPRESS_SHIP_TO_COUNTRY?: string
  MAIN_WORKER: MainWorkerProviderBinding
}

export interface OrderResyncRequestBody {
  idempotencyKey: string
  reason: string
  confirmResync: true
}

export interface OrderResyncResult extends Partial<Omit<CompletedOrderResync, 'resultCode' | 'replayed'>> {
  resultCode: OrderResyncOutcome | 'IN_PROGRESS'
  replayed: boolean
  cooldownUntil: string | null
}

interface Dependencies {
  prepare: typeof prepareOrderResync
  fetchOrder: (env: OrderResyncEnv, orderId: string) => Promise<{ data: AffiliateOrderGetResponse }>
  complete: typeof completeOrderResync
  fail: typeof completeOrderResyncFailure
  getBusinessConfig: typeof getCashbackBusinessConfig
  now: () => Date
}

export async function fetchOrderThroughMainWorker(
  env: OrderResyncEnv,
  orderId: string,
): Promise<{ data: AffiliateOrderGetResponse }> {
  return { data: await env.MAIN_WORKER.fetchAliExpressOrderById(orderId) }
}

const defaults: Dependencies = {
  prepare: prepareOrderResync,
  fetchOrder: fetchOrderThroughMainWorker,
  complete: completeOrderResync,
  fail: completeOrderResyncFailure,
  getBusinessConfig: getCashbackBusinessConfig,
  now: () => new Date(),
}

class NormalizedProviderFailure extends Error {
  constructor(readonly outcome: Extract<OrderResyncOutcome,
    'NOT_FOUND' | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED' | 'MALFORMED_PROVIDER_RESPONSE' | 'IDENTITY_CONFLICT'>) {
    super(outcome)
  }
}

export function parseOrderResyncBody(body: unknown): OrderResyncRequestBody | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some((key) => !['idempotencyKey', 'reason', 'confirmResync'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3
    || /[\u0000-\u001f\u007f]/.test(reason) || value.confirmResync !== true) return null
  return { idempotencyKey, reason, confirmResync: true }
}

function responseCode(data: AffiliateOrderGetResponse): string {
  return String(data.aliexpress_affiliate_order_get_response?.resp_result?.resp_code
    ?? data.code ?? data.error_response?.code ?? '')
}

function providerMessage(data: AffiliateOrderGetResponse): string {
  return [data.message, data.error_response?.msg, data.error_response?.sub_code,
    data.error_response?.sub_msg,
    data.aliexpress_affiliate_order_get_response?.resp_result?.resp_msg]
    .filter((value): value is string => typeof value === 'string')
    .join(' ').toLowerCase()
}

function normalizeProviderOrders(
  data: AffiliateOrderGetResponse,
  requestedOrderId: string,
  observedAt: Date,
  env: OrderResyncEnv,
): NewAffiliateOrder[] {
  const code = responseCode(data)
  if (code === '405') throw new NormalizedProviderFailure('NOT_FOUND')
  if (code !== '200') {
    const message = providerMessage(data)
    throw new NormalizedProviderFailure(
      /rate|traffic|throttl|too many/.test(message) ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE',
    )
  }
  const providerOrders = getAffiliateOrderDetails(data)
  if (providerOrders.length === 0) throw new NormalizedProviderFailure('NOT_FOUND')
  if (providerOrders.length > 100) throw new NormalizedProviderFailure('MALFORMED_PROVIDER_RESPONSE')
  let normalized: NewAffiliateOrder[]
  try {
    normalized = providerOrders.map((order) => normalizeAffiliateOrderObservation(order, observedAt))
  } catch {
    throw new NormalizedProviderFailure('MALFORMED_PROVIDER_RESPONSE')
  }
  const expectedTracking = env.ALIEXPRESS_TRACKING_ID?.trim() || 'bot'
  const observedCountries = new Set(normalized.map((order) => order.shipToCountry?.toUpperCase()))
  if (normalized.some((order) => order.orderId !== requestedOrderId
    || order.trackingId !== expectedTracking || !isProviderSupportedDestinationCountry(order.shipToCountry))
    || observedCountries.size !== 1) {
    throw new NormalizedProviderFailure('IDENTITY_CONFLICT')
  }
  if (new Set(normalized.map((order) => order.subOrderId)).size !== normalized.length) {
    throw new NormalizedProviderFailure('MALFORMED_PROVIDER_RESPONSE')
  }
  return normalized.sort((left, right) => left.subOrderId.localeCompare(right.subOrderId))
}

function payload(order: NewAffiliateOrder): Record<string, unknown> {
  if (!(order.lastSyncedAt instanceof Date) || Number.isNaN(order.lastSyncedAt.getTime())) {
    throw new NormalizedProviderFailure('MALFORMED_PROVIDER_RESPONSE')
  }
  return {
    subOrderId: order.subOrderId, orderId: order.orderId,
    trackingId: order.trackingId, orderPlatform: order.orderPlatform,
    shipToCountry: order.shipToCountry, orderStatus: order.orderStatus,
    productId: order.productId, productTitle: order.productTitle,
    productCount: order.productCount, settledCurrency: order.settledCurrency,
    paidAmount: order.paidAmount, commissionRate: order.commissionRate,
    estimatedPaidCommission: order.estimatedPaidCommission,
    estimatedFinishedCommission: order.estimatedFinishedCommission,
    finishedAmount: order.finishedAmount, paidTime: order.paidTime,
    finishedTime: order.finishedTime,
    completedSettlementTime: order.completedSettlementTime,
    createdTime: order.createdTime, observedAt: order.lastSyncedAt.toISOString(),
  }
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function clientFailure(error: unknown): NormalizedProviderFailure {
  if (error instanceof NormalizedProviderFailure) return error
  if (error instanceof AliExpressClientError) {
    if (error.kind === 'rate_limited') return new NormalizedProviderFailure('RATE_LIMITED')
    if (error.kind === 'invalid_response') return new NormalizedProviderFailure('MALFORMED_PROVIDER_RESPONSE')
  }
  return new NormalizedProviderFailure('PROVIDER_UNAVAILABLE')
}

export async function resyncKnownOrder(input: {
  orderId: string
  actorSubject: string
  actorEmail: string | null
  requestId: string
  body: OrderResyncRequestBody
}, env: OrderResyncEnv, dependencies: Dependencies = defaults): Promise<OrderResyncResult> {
  const prepared = await dependencies.prepare({
    orderId: input.orderId,
    actorSubject: input.actorSubject,
    actorEmail: input.actorEmail,
    requestId: input.requestId,
    ...input.body,
  }, env)
  if (prepared.resultCode === 'duplicate' || prepared.resultCode === 'not_found'
    || prepared.resultCode === 'cooldown') {
    if (!prepared.storedOutcome) throw new Error('Stored order resync result is missing.')
    return { resultCode: prepared.storedOutcome, replayed: prepared.resultCode === 'duplicate', cooldownUntil: prepared.cooldownUntil }
  }
  if (prepared.resultCode === 'in_progress') {
    return { resultCode: 'IN_PROGRESS', replayed: false, cooldownUntil: prepared.cooldownUntil }
  }

  const observedAt = dependencies.now()
  let data: AffiliateOrderGetResponse
  try {
    const fetched = await dependencies.fetchOrder(env, input.orderId)
    data = fetched.data
  } catch (error) {
    const failure = clientFailure(error)
    const completed = await dependencies.fail({
      attemptId: prepared.attemptId, actorSubject: input.actorSubject,
      requestId: input.requestId, resultCode: failure.outcome,
    }, env)
    return { ...completed, cooldownUntil: null }
  }

  let orders: NewAffiliateOrder[]
  try {
    orders = normalizeProviderOrders(data, input.orderId, observedAt, env)
  } catch (error) {
    const failure = clientFailure(error)
    const completed = await dependencies.fail({
      attemptId: prepared.attemptId, actorSubject: input.actorSubject,
      requestId: input.requestId, resultCode: failure.outcome,
    }, env)
    return { ...completed, cooldownUntil: null }
  }
  const normalized = orders.map(payload)
  const responseHash = await sha256(JSON.stringify(normalized))
  const business = await dependencies.getBusinessConfig(env)
  const result = await dependencies.complete({
    attemptId: prepared.attemptId,
    actorSubject: input.actorSubject,
    requestId: input.requestId,
    observedAt,
    expectedTrackingId: env.ALIEXPRESS_TRACKING_ID?.trim() || 'bot',
    expectedShipToCountry: orders[0]!.shipToCountry!.toUpperCase(),
    customerShareBps: business.customerCommissionShareBps,
    responseHash,
    orders: normalized,
  }, env)
  return { ...result, cooldownUntil: null }
}
