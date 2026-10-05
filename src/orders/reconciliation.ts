import { eq, sql } from 'drizzle-orm'
import { getCashbackBusinessConfig, type CashbackBusinessEnv } from '../cashback/config'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { affiliateOrders, type NewAffiliateOrder } from '../db/schema'
import { isProviderSupportedDestinationCountry } from '../countries/catalog'

export type OrderReconciliationSource = 'scheduled' | 'manual_future'

export interface OrderReconciliationResult {
  resultCode: 'reconciled' | 'stale' | 'needs_review'
  claimBefore: string | null
  claimAfter: string | null
  changedOrderCount: number
  itemsCreated: number
  itemsSettled: number
  itemsCancelled: number
  itemsReversed: number
  settlementIssues: number
  warnings: string[]
}

export type OrderReconciliationEnv = DatabaseEnv & CashbackBusinessEnv & {
  ALIEXPRESS_TRACKING_ID?: string
  ALIEXPRESS_SHIP_TO_COUNTRY?: string
}

function exactInteger(value: unknown, name: string): number {
  const parsed = typeof value === 'number' ? value : Number(String(value))
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Order reconciliation returned invalid ${name}.`)
  }
  return parsed
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function warnings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('Order reconciliation returned invalid warnings.')
  }
  return value
}

function normalizedPayload(order: NewAffiliateOrder): Record<string, unknown> {
  if (!(order.lastSyncedAt instanceof Date) || Number.isNaN(order.lastSyncedAt.getTime())) {
    throw new Error('A valid provider observation timestamp is required.')
  }
  return {
    subOrderId: order.subOrderId,
    orderId: order.orderId,
    trackingId: order.trackingId,
    orderPlatform: order.orderPlatform,
    shipToCountry: order.shipToCountry,
    orderStatus: order.orderStatus,
    productId: order.productId,
    productTitle: order.productTitle,
    productCount: order.productCount,
    settledCurrency: order.settledCurrency,
    paidAmount: order.paidAmount,
    commissionRate: order.commissionRate,
    estimatedPaidCommission: order.estimatedPaidCommission,
    estimatedFinishedCommission: order.estimatedFinishedCommission,
    finishedAmount: order.finishedAmount,
    paidTime: order.paidTime,
    finishedTime: order.finishedTime,
    completedSettlementTime: order.completedSettlementTime,
    createdTime: order.createdTime,
    observedAt: order.lastSyncedAt.toISOString(),
  }
}

export async function reconcileNormalizedParentOrders(
  parentOrderId: string,
  orders: readonly NewAffiliateOrder[],
  observedAt: Date,
  env: OrderReconciliationEnv,
  source: OrderReconciliationSource = 'scheduled',
): Promise<OrderReconciliationResult> {
  if (orders.length === 0) throw new Error('At least one normalized provider order is required.')
  if (orders.some((order) => order.orderId !== parentOrderId)) {
    throw new Error('Provider sub-orders must share the requested parent order.')
  }
  const trackingId = env.ALIEXPRESS_TRACKING_ID?.trim() || 'bot'
  const countries = new Set(orders.map((order) => order.shipToCountry?.trim().toUpperCase()))
  if (countries.size !== 1) throw new Error('Provider sub-orders must share one destination country.')
  const shipToCountry = [...countries][0]
  if (!isProviderSupportedDestinationCountry(shipToCountry)) {
    throw new Error('Provider order destination is not enabled for tracked shopping.')
  }
  const db = createDatabase(env)
  const business = await getCashbackBusinessConfig(env, db)
  const shareBps = business.customerCommissionShareBps
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from order_reconciliation_api.reconcile_parent_order(
      ${parentOrderId}, ${observedAt}, ${trackingId}, ${shipToCountry},
      ${shareBps}, ${source}, ${JSON.stringify(orders.map(normalizedPayload))}::jsonb
    )
  `)
  const row = result.rows[0]
  if (!row || !['reconciled', 'stale', 'needs_review'].includes(String(row.result_code))) {
    throw new Error('Order reconciliation did not return a valid result.')
  }
  return {
    resultCode: String(row.result_code) as OrderReconciliationResult['resultCode'],
    claimBefore: nullableText(row.claim_before),
    claimAfter: nullableText(row.claim_after),
    changedOrderCount: exactInteger(row.changed_order_count, 'changed order count'),
    itemsCreated: exactInteger(row.items_created, 'created item count'),
    itemsSettled: exactInteger(row.items_settled, 'settled item count'),
    itemsCancelled: exactInteger(row.items_cancelled, 'cancelled item count'),
    itemsReversed: exactInteger(row.items_reversed, 'reversed item count'),
    settlementIssues: exactInteger(row.settlement_issues, 'settlement issue count'),
    warnings: warnings(row.warnings),
  }
}

export async function reconcileStoredParentOrder(
  parentOrderId: string,
  env: OrderReconciliationEnv,
): Promise<OrderReconciliationResult | null> {
  const db = createDatabase(env)
  const rows = await db.select().from(affiliateOrders)
    .where(eq(affiliateOrders.orderId, parentOrderId))
  if (rows.length === 0) return null
  const observedAt = rows.reduce(
    (latest, row) => row.lastSyncedAt > latest ? row.lastSyncedAt : latest,
    rows[0].lastSyncedAt,
  )
  return reconcileNormalizedParentOrders(parentOrderId, rows, observedAt, env, 'scheduled')
}
