import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  affiliateOrders,
  cashbackClaims,
  cashbackItems,
  withdrawalPayoutAllocations,
  withdrawalRequests,
} from '../db/schema'
import type {
  CustomerOrderHistoryItem,
  CustomerOrderItem,
  CustomerWithdrawalHistoryItem,
} from '../telegram/history'
import type { CustomerLocale } from '../i18n/customer'
import { normalizeExactDecimalResult } from '../cashback/balance'

export type CustomerHistoryEnv = DatabaseEnv

export interface CustomerActivityCounts {
  trackedOrderCount: number
  withdrawalCount: number
}

export async function getCustomerActivityCounts(
  userId: number,
  env: CustomerHistoryEnv,
): Promise<CustomerActivityCounts> {
  const db = createDatabase(env)
  const [orders, withdrawals] = await Promise.all([
    db.select({ count: sql<number>`count(*)::integer` })
      .from(cashbackClaims)
      .where(eq(cashbackClaims.userId, userId)),
    db.select({ count: sql<number>`count(*)::integer` })
      .from(withdrawalRequests)
      .where(eq(withdrawalRequests.userId, userId)),
  ])
  return {
    trackedOrderCount: orders[0]?.count ?? 0,
    withdrawalCount: withdrawals[0]?.count ?? 0,
  }
}

export async function getCustomerEstimatedEarnings(
  userId: number,
  env: CustomerHistoryEnv,
): Promise<string> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('A valid internal user ID is required.')
  const db = createDatabase(env)
  const result = await db.execute<{ estimated_earnings_usd: string }>(sql`
    select coalesce(sum(ao.estimated_paid_commission * ci.customer_share_bps / 10000), 0)::text
      as estimated_earnings_usd
    from cashback_items ci
    inner join cashback_claims cc on cc.id = ci.claim_id
    inner join affiliate_orders ao on ao.sub_order_id = ci.sub_order_id
    where cc.user_id = ${userId}
      and ci.state = 'pending'
      and ci.cashback_amount is null
      and ao.settled_currency = 'USD'
      and ao.estimated_paid_commission is not null
      and ao.order_status in ('Payment Completed', 'Buyer Confirmed Receipt')
  `)
  return normalizeExactDecimalResult(result.rows[0]?.estimated_earnings_usd, '0')
}

function formatDate(value: Date | string | null, locale: CustomerLocale = 'en'): string {
  if (!value) return 'Date unavailable'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-DZ' : locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

function normalizeDecimal(value: string | null): string | undefined {
  if (value === null || !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined
  return value.trim()
}

function decimalParts(value: string): [bigint, number] {
  const [whole, fraction = ''] = value.split('.')
  return [BigInt(whole + fraction), fraction.length]
}

function addDecimals(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right
  if (!right) return left
  const [leftInt, leftScale] = decimalParts(left)
  const [rightInt, rightScale] = decimalParts(right)
  const scale = Math.max(leftScale, rightScale)
  const total = leftInt * 10n ** BigInt(scale - leftScale) + rightInt * 10n ** BigInt(scale - rightScale)
  const text = total.toString().padStart(scale + 1, '0')
  if (scale === 0) return text
  return `${text.slice(0, -scale)}.${text.slice(-scale)}`
    .replace(/0+$/, '')
    .replace(/\.$/, '')
}

export function multiplyExactDecimalByBasisPoints(value: string, basisPoints: number): string {
  if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isSafeInteger(basisPoints) || basisPoints < 0 || basisPoints > 10_000) {
    throw new Error('Estimated cashback inputs are invalid.')
  }
  const [integer, scale] = decimalParts(value)
  const resultScale = scale + 4
  const product = integer * BigInt(basisPoints)
  const text = product.toString().padStart(resultScale + 1, '0')
  return `${text.slice(0, -resultScale)}.${text.slice(-resultScale)}`
    .replace(/0+$/, '')
    .replace(/\.$/, '') || '0'
}

function itemState(state: string): CustomerOrderItem['status'] {
  if (state === 'settled_waiting_withdrawal') return 'waiting_for_funding'
  if (state === 'reserved_for_withdrawal') return 'reserved_for_withdrawal'
  if (state === 'cancelled') return 'non_eligible'
  if (state === 'reversed') return 'reversed'
  if (state === 'available') return 'available'
  if (state === 'paid') return 'paid'
  return 'pending'
}

export function summaryForItems(items: readonly CustomerOrderItem[]) {
  const summary: CustomerOrderHistoryItem['summary'] = {}
  for (const item of items) {
    if (item.estimatedAmount) summary.estimated = addDecimals(summary.estimated, item.estimatedAmount)
    if (!item.amount) continue
    if (item.status === 'pending') summary.pending = addDecimals(summary.pending, item.amount)
    else if (item.status === 'waiting_for_funding') summary.waitingForFunding = addDecimals(summary.waitingForFunding, item.amount)
    else if (item.status === 'available') summary.available = addDecimals(summary.available, item.amount)
    else if (item.status === 'reserved_for_withdrawal') summary.reserved = addDecimals(summary.reserved, item.amount)
    else if (item.status === 'paid') summary.paid = addDecimals(summary.paid, item.amount)
  }
  return summary
}

export interface CustomerOrderItemRow {
  claimId?: number
  state: string
  amount: string | null
  currency: string | null
  customerShareBps: number
  providerStatus: string
  providerEstimatedCommission: string | null
  providerCurrency: string | null
}

export function customerOrderItem(row: CustomerOrderItemRow): CustomerOrderItem {
  const status = itemState(row.state)
  const amount = row.currency === 'USD' ? normalizeDecimal(row.amount) : undefined
  const providerEstimate = row.providerCurrency === 'USD'
    ? normalizeDecimal(row.providerEstimatedCommission)
    : undefined
  const estimatedAmount = row.state === 'pending'
    && ['Payment Completed', 'Buyer Confirmed Receipt'].includes(row.providerStatus)
    && providerEstimate !== undefined
      ? multiplyExactDecimalByBasisPoints(providerEstimate, row.customerShareBps)
      : undefined
  const receiptConfirmed = ['Buyer Confirmed Receipt', 'Completed Settlement'].includes(row.providerStatus)
  return {
    status,
    ...(amount ? { amount } : {}),
    ...(estimatedAmount ? { estimatedAmount } : {}),
    ...(row.state === 'pending' && receiptConfirmed ? { receiptConfirmed: true } : {}),
  }
}

export function parentStatus(claimStatus: string, items: readonly CustomerOrderItem[]): CustomerOrderHistoryItem['status'] {
  if (claimStatus === 'expired_unverified') return 'expired_unverified'
  if (claimStatus === 'cancelled') return 'non_eligible'
  if (items.length === 0) {
    return claimStatus === 'pending' ? 'pending' : 'awaiting_order'
  }
  const statuses = [...new Set(items.map((item) => item.status))]
  return statuses.length === 1 ? statuses[0] : 'mixed'
}

const customerItemSelection = {
  claimId: cashbackItems.claimId,
  state: cashbackItems.state,
  amount: cashbackItems.cashbackAmount,
  currency: cashbackItems.sourceCurrency,
  customerShareBps: cashbackItems.customerShareBps,
  providerStatus: affiliateOrders.orderStatus,
  providerEstimatedCommission: affiliateOrders.estimatedPaidCommission,
  providerCurrency: affiliateOrders.settledCurrency,
}

export async function listCustomerOrders(
  userId: number,
  env: CustomerHistoryEnv,
): Promise<CustomerOrderHistoryItem[]> {
  const db = createDatabase(env)
  const claims = await db.select({
    id: cashbackClaims.id,
    orderId: cashbackClaims.orderId,
    webReference: cashbackClaims.webReference,
    status: cashbackClaims.status,
    claimedAt: cashbackClaims.claimedAt,
  }).from(cashbackClaims).where(eq(cashbackClaims.userId, userId)).orderBy(desc(cashbackClaims.claimedAt)).limit(10)
  if (claims.length === 0) return []

  const items = await db.select(customerItemSelection).from(cashbackItems)
    .innerJoin(affiliateOrders, eq(affiliateOrders.subOrderId, cashbackItems.subOrderId))
    .where(inArray(cashbackItems.claimId, claims.map((claim) => claim.id)))
  const byClaim = new Map<number, CustomerOrderItem[]>()
  for (const item of items) {
    const list = byClaim.get(item.claimId) ?? []
    list.push(customerOrderItem(item))
    byClaim.set(item.claimId, list)
  }

  return claims.map((claim) => {
    const claimItems = byClaim.get(claim.id) ?? []
    const status = parentStatus(claim.status, claimItems)
    return { orderId: claim.orderId, webReference: claim.webReference, date: formatDate(claim.claimedAt), status, items: claimItems, summary: summaryForItems(claimItems) }
  })
}

export async function listCustomerOrdersPage(
  userId: number,
  page: number,
  locale: CustomerLocale,
  env: CustomerHistoryEnv,
  limit = 5,
): Promise<{ items: CustomerOrderHistoryItem[]; page: number; totalPages: number; total: number }> {
  const requestedPage = Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000) : 1
  const safeLimit = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 10) : 5
  const db = createDatabase(env)
  const countRows = await db.select({ count: sql<number>`count(*)::integer` })
    .from(cashbackClaims)
    .where(eq(cashbackClaims.userId, userId))
  const total = countRows[0]?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(total / safeLimit))
  const safePage = Math.min(requestedPage, totalPages)
  const claims = await db.select({
      id: cashbackClaims.id,
      orderId: cashbackClaims.orderId,
      webReference: cashbackClaims.webReference,
      status: cashbackClaims.status,
      claimedAt: cashbackClaims.claimedAt,
    }).from(cashbackClaims)
      .where(eq(cashbackClaims.userId, userId))
      .orderBy(desc(cashbackClaims.claimedAt))
      .limit(safeLimit)
      .offset((safePage - 1) * safeLimit)
  if (claims.length === 0) return { items: [], page: safePage, totalPages, total }
  const items = await db.select(customerItemSelection).from(cashbackItems)
    .innerJoin(affiliateOrders, eq(affiliateOrders.subOrderId, cashbackItems.subOrderId))
    .where(inArray(cashbackItems.claimId, claims.map((claim) => claim.id)))
  const byClaim = new Map<number, CustomerOrderItem[]>()
  for (const item of items) {
    const list = byClaim.get(item.claimId) ?? []
    list.push(customerOrderItem(item))
    byClaim.set(item.claimId, list)
  }
  return {
    items: claims.map((claim) => {
      const claimItems = byClaim.get(claim.id) ?? []
      const status = parentStatus(claim.status, claimItems)
      return { orderId: claim.orderId, webReference: claim.webReference, date: formatDate(claim.claimedAt, locale), status, items: claimItems, summary: summaryForItems(claimItems) }
    }),
    page: safePage,
    totalPages,
    total,
  }
}

export async function getCustomerOrder(
  userId: number,
  orderId: string,
  env: CustomerHistoryEnv,
): Promise<CustomerOrderHistoryItem | null> {
  const db = createDatabase(env)
  const [claim] = await db.select({ id: cashbackClaims.id, orderId: cashbackClaims.orderId, status: cashbackClaims.status, claimedAt: cashbackClaims.claimedAt })
    .from(cashbackClaims)
    .where(and(eq(cashbackClaims.userId, userId), eq(cashbackClaims.orderId, orderId)))
    .limit(1)
  return claim ? getCustomerOrderFromClaim(claim, db) : null
}

export async function getCustomerOrderByWebReference(
  userId: number,
  reference: string,
  locale: CustomerLocale,
  env: CustomerHistoryEnv,
): Promise<CustomerOrderHistoryItem | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return null
  }
  const db = createDatabase(env)
  const [claim] = await db.select({
    id: cashbackClaims.id,
    orderId: cashbackClaims.orderId,
    webReference: cashbackClaims.webReference,
    status: cashbackClaims.status,
    claimedAt: cashbackClaims.claimedAt,
  }).from(cashbackClaims).where(and(
    eq(cashbackClaims.userId, userId),
    eq(cashbackClaims.webReference, reference.toLowerCase()),
  )).limit(1)
  return claim ? getCustomerOrderFromClaim(claim, db, locale) : null
}

async function getCustomerOrderFromClaim(
  claim: { id: number; orderId: string; webReference?: string; status: string; claimedAt: Date },
  db: ReturnType<typeof createDatabase>,
  locale: CustomerLocale = 'en',
): Promise<CustomerOrderHistoryItem> {
  const rows = await db.select(customerItemSelection).from(cashbackItems)
    .innerJoin(affiliateOrders, eq(affiliateOrders.subOrderId, cashbackItems.subOrderId))
    .where(eq(cashbackItems.claimId, claim.id))
  const items = rows.map(customerOrderItem)
  const status = parentStatus(claim.status, items)
  return { orderId: claim.orderId, webReference: claim.webReference, date: formatDate(claim.claimedAt, locale), status, items, summary: summaryForItems(items) }
}

export async function listCustomerWithdrawals(
  userId: number,
  env: CustomerHistoryEnv,
  locale: CustomerLocale = 'en',
): Promise<CustomerWithdrawalHistoryItem[]> {
  const db = createDatabase(env)
  const rows = await db.select({ id: withdrawalRequests.id, amountUsd: withdrawalRequests.requestedAmountUsd, status: withdrawalRequests.status, method: withdrawalRequests.payoutMethod, allocationModel: withdrawalRequests.allocationModel, network: withdrawalRequests.walletNetwork, wallet: withdrawalRequests.walletAddress, phone: withdrawalRequests.phoneNumber, requestedAt: withdrawalRequests.requestedAt })
    .from(withdrawalRequests).where(eq(withdrawalRequests.userId, userId)).orderBy(desc(withdrawalRequests.requestedAt)).limit(10)
  const allocationRows = rows.length === 0 ? [] : await db.select({
    withdrawalRequestId: withdrawalPayoutAllocations.withdrawalRequestId,
    methodDisplayName: withdrawalPayoutAllocations.methodDisplayNameSnapshot,
    amountUsd: withdrawalPayoutAllocations.amountUsd,
    destinationType: withdrawalPayoutAllocations.destinationTypeSnapshot,
    destinationData: withdrawalPayoutAllocations.destinationData,
  }).from(withdrawalPayoutAllocations).where(inArray(withdrawalPayoutAllocations.withdrawalRequestId, rows.map(row => row.id)))
  const byWithdrawal = new Map<number, CustomerWithdrawalHistoryItem['allocations']>()
  for (const allocation of allocationRows) {
    const data = allocation.destinationData && typeof allocation.destinationData === 'object' && !Array.isArray(allocation.destinationData)
      ? allocation.destinationData as Record<string, unknown> : {}
    const destination = allocation.destinationType === 'usdt_wallet' ? data.walletAddress : data.phoneNumber
    const context = allocation.destinationType === 'usdt_wallet' ? data.walletNetwork : data.mobileOperator
    const list = byWithdrawal.get(allocation.withdrawalRequestId) ?? []
    list.push({ method: allocation.methodDisplayName, amountUsd: normalizeDecimal(allocation.amountUsd) ?? '0', destination: typeof destination === 'string' ? destination : '', context: typeof context === 'string' ? context : undefined })
    byWithdrawal.set(allocation.withdrawalRequestId, list)
  }
  return rows.map((row) => ({ amountUsd: normalizeDecimal(row.amountUsd) ?? '0', status: row.status as CustomerWithdrawalHistoryItem['status'], method: row.method, network: row.network ?? undefined, destination: row.method === 'usdt_wallet' ? row.wallet ?? '' : row.phone ?? '', allocations: byWithdrawal.get(row.id), requestedDate: formatDate(row.requestedAt, locale) }))
}
