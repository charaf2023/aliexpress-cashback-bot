import {
  getUserUsdCashbackBalance,
  normalizeExactDecimalResult,
  type CashbackBalanceEnv,
  type UserUsdCashbackBalance,
} from '../cashback/balance'
import {
  getCustomerActivityCounts,
  getCustomerEstimatedEarnings,
  getCustomerOrderByWebReference,
  listCustomerOrdersPage,
  listCustomerWithdrawals,
  type CustomerActivityCounts,
  type CustomerHistoryEnv,
} from '../history/service'
import type { CustomerLocale } from '../i18n/customer'
import { createDatabase } from '../db/client'
import { customerNotificationOutbox } from '../db/schema'
import { desc, eq, sql } from 'drizzle-orm'
import { renderLifecycleNotification } from '../notifications/render'
import { getCustomerDestination } from '../countries/service'
import type {
  CustomerOrderHistoryItem,
  CustomerOrderItem,
  CustomerWithdrawalHistoryItem,
} from '../telegram/history'

export type CustomerWebEnv = CashbackBalanceEnv & CustomerHistoryEnv

export type CustomerSafeOrderStatus =
  | 'awaiting_order'
  | 'tracking'
  | 'waiting_for_funding'
  | 'available'
  | 'withdrawal_in_progress'
  | 'paid'
  | 'not_eligible'
  | 'mixed'

export type CustomerOrderMilestone =
  | { type: 'step'; step: 1 | 2 | 3 | 4 | 5 | 6 | 7 }
  | { type: 'exception'; reason: 'verification_expired' | 'not_eligible' | 'reversed' }
  | { type: 'mixed' }

export type CustomerSafeWithdrawalStatus =
  | 'requested'
  | 'processing'
  | 'paid'
  | 'unsuccessful'
  | 'cancelled'

export interface CustomerWebBalance {
  availableUsd: string
  processingUsd: string
  totalUsd: string
  paidUsd: string
  minimumWithdrawalUsd: string
  canRequestWithdrawal: boolean
  remainingToMinimumUsd: string
  excludedNonUsdItemCount: number
}

export interface CustomerWebOrderItem {
  status: Exclude<CustomerSafeOrderStatus, 'mixed'>
  milestone: CustomerOrderMilestone
  amountUsd?: string
  estimatedAmountUsd?: string
}

export interface CustomerWebOrder {
  merchant: 'AliExpress'
  reference: string
  detailReference?: string
  date: string
  status: CustomerSafeOrderStatus
  milestone: CustomerOrderMilestone
  items: CustomerWebOrderItem[]
  summary: {
    estimatedUsd?: string
    confirmedPendingUsd?: string
    availableUsd?: string
    withdrawalInProgressUsd?: string
    withdrawnUsd?: string
  }
}

export interface CustomerWebWithdrawal {
  amountUsd: string
  status: CustomerSafeWithdrawalStatus
  method: 'usdt' | 'mobile_top_up' | 'split'
  methodContext?: string
  requestedDate: string
}

export interface CustomerWebServiceDependencies {
  getDestination(userId: number, env: CustomerWebEnv): ReturnType<typeof getCustomerDestination>
  getBalance(userId: number, env: CustomerWebEnv): Promise<UserUsdCashbackBalance>
  getCounts(userId: number, env: CustomerWebEnv): Promise<CustomerActivityCounts>
  getEstimatedEarnings(userId: number, env: CustomerWebEnv): Promise<string>
  getOrders(
    userId: number,
    page: number,
    locale: CustomerLocale,
    env: CustomerWebEnv,
    limit: number,
  ): ReturnType<typeof listCustomerOrdersPage>
  getWithdrawals(
    userId: number,
    env: CustomerWebEnv,
    locale: CustomerLocale,
  ): Promise<CustomerWithdrawalHistoryItem[]>
  getNotifications?(
    userId: number,
    locale: CustomerLocale,
    page: number,
    env: CustomerWebEnv,
    limit: number,
  ): ReturnType<typeof getCustomerWebNotifications>
}

const defaultDependencies: CustomerWebServiceDependencies = {
  getDestination: getCustomerDestination,
  getBalance: getUserUsdCashbackBalance,
  getCounts: getCustomerActivityCounts,
  getEstimatedEarnings: getCustomerEstimatedEarnings,
  getOrders: listCustomerOrdersPage,
  getWithdrawals: listCustomerWithdrawals,
  getNotifications: getCustomerWebNotifications,
}

export interface CustomerWebNotification {
  id: number
  eventType: string
  title: string
  body: string
  createdAt: string
  ctaPath: string
  amount: string | null
  currency: string | null
  readAt: string | null
  unread: boolean
}

export function renderCustomerWebNotification(
  eventType: string,
  payload: unknown,
  createdAt: Date,
  locale: CustomerLocale,
  id = 0,
  readAt: Date | null = null,
): CustomerWebNotification | null {
  const rendered = renderLifecycleNotification(eventType, payload, locale)
  if (!rendered) return null
  return {
    id,
    eventType: rendered.eventType,
    title: rendered.title,
    body: rendered.body,
    createdAt: createdAt.toISOString(),
    ctaPath: rendered.ctaPath,
    amount: rendered.amount,
    currency: rendered.currency,
    readAt: readAt?.toISOString()??null,
    unread: readAt===null,
  }
}

export async function getCustomerWebNotifications(
  userId: number,
  locale: CustomerLocale,
  page: number,
  env: CustomerWebEnv,
  limit = 20,
): Promise<{ items: CustomerWebNotification[]; page: number; totalPages: number; total: number }> {
  const safePage = Math.min(Math.max(page, 1), 1000)
  const safeLimit = Math.min(Math.max(limit, 1), 25)
  const db = createDatabase(env)
  const [rows, totals] = await Promise.all([
    db.select({ id:customerNotificationOutbox.id,eventType: customerNotificationOutbox.eventType, payload: customerNotificationOutbox.payload, createdAt: customerNotificationOutbox.createdAt,readAt:customerNotificationOutbox.readAt })
      .from(customerNotificationOutbox).where(eq(customerNotificationOutbox.userId, userId))
      .orderBy(desc(customerNotificationOutbox.createdAt), desc(customerNotificationOutbox.id))
      .limit(safeLimit).offset((safePage - 1) * safeLimit),
    db.select({ count: sql<number>`count(*)::int` }).from(customerNotificationOutbox)
      .where(eq(customerNotificationOutbox.userId, userId)),
  ])
  const items = rows.flatMap((row) => {
    const rendered = renderCustomerWebNotification(row.eventType,row.payload,row.createdAt,locale,row.id,row.readAt)
    return rendered ? [rendered] : []
  })
  const total = totals[0]?.count ?? 0
  return { items, page: safePage, totalPages: Math.max(1, Math.ceil(total / safeLimit)), total }
}

function decimalParts(value: string): [bigint, number] {
  const normalized = normalizeExactDecimalResult(value, '0')
  const [whole, fraction = ''] = normalized.split('.')
  return [BigInt(`${whole}${fraction}`), fraction.length]
}

export function addExactDecimals(...values: string[]): string {
  const parts = values.map(decimalParts)
  const scale = Math.max(0, ...parts.map(([, partScale]) => partScale))
  const total = parts.reduce(
    (sum, [value, valueScale]) => sum + value * 10n ** BigInt(scale - valueScale),
    0n,
  )
  if (scale === 0) return total.toString()
  const text = total.toString().padStart(scale + 1, '0')
  const normalized = `${text.slice(0, -scale)}.${text.slice(-scale)}`
    .replace(/0+$/, '')
    .replace(/\.$/, '')
  return normalized || '0'
}

function safeBalance(balance: UserUsdCashbackBalance): CustomerWebBalance {
  const processingUsd = addExactDecimals(
    balance.pendingUsd,
    balance.waitingForFundingUsd,
    balance.reservedForWithdrawalUsd,
  )
  return {
    availableUsd: balance.availableUsd,
    processingUsd,
    totalUsd: addExactDecimals(balance.availableUsd, processingUsd),
    paidUsd: balance.paidUsd,
    minimumWithdrawalUsd: balance.minimumWithdrawalUsd,
    canRequestWithdrawal: balance.canRequestWithdrawal,
    remainingToMinimumUsd: balance.remainingToMinimumUsd,
    excludedNonUsdItemCount: balance.excludedNonUsdItemCount,
  }
}

function safeOrderStatus(status: CustomerOrderHistoryItem['status'] | CustomerOrderItem['status']): CustomerSafeOrderStatus {
  if (status === 'awaiting_order') return 'awaiting_order'
  if (status === 'pending') return 'tracking'
  if (status === 'waiting_for_funding') return 'waiting_for_funding'
  if (status === 'available') return 'available'
  if (status === 'reserved_for_withdrawal') return 'withdrawal_in_progress'
  if (status === 'paid') return 'paid'
  if (status === 'mixed') return 'mixed'
  if (status === 'expired_unverified' || status === 'non_eligible' || status === 'reversed') return 'not_eligible'
  return 'tracking'
}

function safeParentOrderStatus(order: CustomerOrderHistoryItem): CustomerSafeOrderStatus {
  if (order.status === 'expired_unverified' || order.status === 'non_eligible' || order.status === 'reversed') {
    return safeOrderStatus(order.status)
  }
  const itemStatuses = [...new Set((order.items ?? []).map((item) => safeOrderStatus(item.status)))]
  if (itemStatuses.length === 0) return safeOrderStatus(order.status)
  return itemStatuses.length === 1 ? itemStatuses[0] : 'mixed'
}

function milestoneForStatus(
  status: CustomerOrderHistoryItem['status'] | CustomerOrderItem['status'],
  receiptConfirmed = false,
): CustomerOrderMilestone {
  if (status === 'expired_unverified') return { type: 'exception', reason: 'verification_expired' }
  if (status === 'non_eligible') return { type: 'exception', reason: 'not_eligible' }
  if (status === 'reversed') return { type: 'exception', reason: 'reversed' }
  if (status === 'mixed') return { type: 'mixed' }
  if (status === 'awaiting_order') return { type: 'step', step: 1 }
  if (status === 'pending') return { type: 'step', step: receiptConfirmed ? 3 : 2 }
  if (status === 'waiting_for_funding') return { type: 'step', step: 4 }
  if (status === 'available') return { type: 'step', step: 5 }
  if (status === 'reserved_for_withdrawal') return { type: 'step', step: 6 }
  if (status === 'paid') return { type: 'step', step: 7 }
  return { type: 'step', step: 2 }
}

function parentMilestone(order: CustomerOrderHistoryItem): CustomerOrderMilestone {
  if (order.status === 'expired_unverified' || order.status === 'non_eligible' || order.status === 'reversed') {
    return milestoneForStatus(order.status)
  }
  const items = order.items ?? []
  if (items.length === 0) return milestoneForStatus(order.status)
  const milestones = items.map((item) => milestoneForStatus(item.status, item.receiptConfirmed))
  const first = milestones[0]
  return milestones.every((milestone) => JSON.stringify(milestone) === JSON.stringify(first))
    ? first
    : { type: 'mixed' }
}

function safeOrder(order: CustomerOrderHistoryItem): CustomerWebOrder {
  const summary = order.summary ?? {}
  const confirmedPendingParts = [summary.pending, summary.waitingForFunding].filter((value): value is string => Boolean(value))
  return {
    merchant: 'AliExpress',
    reference: order.orderId,
    ...(order.webReference ? { detailReference: order.webReference } : {}),
    date: order.date,
    status: safeParentOrderStatus(order),
    milestone: parentMilestone(order),
    items: (order.items ?? []).map((item) => ({
      status: safeOrderStatus(item.status) as Exclude<CustomerSafeOrderStatus, 'mixed'>,
      milestone: milestoneForStatus(item.status, item.receiptConfirmed),
      ...(item.amount ? { amountUsd: item.amount } : {}),
      ...(item.estimatedAmount ? { estimatedAmountUsd: item.estimatedAmount } : {}),
    })),
    summary: {
      ...(summary.estimated ? { estimatedUsd: summary.estimated } : {}),
      ...(confirmedPendingParts.length ? { confirmedPendingUsd: addExactDecimals(...confirmedPendingParts) } : {}),
      ...(summary.available ? { availableUsd: summary.available } : {}),
      ...(summary.reserved ? { withdrawalInProgressUsd: summary.reserved } : {}),
      ...(summary.paid ? { withdrawnUsd: summary.paid } : {}),
    },
  }
}

export async function getCustomerWebOrderDetail(
  userId: number,
  locale: CustomerLocale,
  reference: string,
  env: CustomerWebEnv,
): Promise<CustomerWebOrder | null> {
  const order = await getCustomerOrderByWebReference(userId, reference, locale, env)
  return order ? safeOrder(order) : null
}

function safeWithdrawalStatus(status: CustomerWithdrawalHistoryItem['status']): CustomerSafeWithdrawalStatus {
  if (status === 'paid') return 'paid'
  if (status === 'processing') return 'processing'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'rejected' || status === 'failed') return 'unsuccessful'
  return 'requested'
}

function safeWithdrawal(withdrawal: CustomerWithdrawalHistoryItem): CustomerWebWithdrawal {
  const split = Boolean(withdrawal.allocations?.length)
  const method = split ? 'split' : withdrawal.method === 'usdt_wallet' ? 'usdt' : 'mobile_top_up'
  return {
    amountUsd: withdrawal.amountUsd,
    status: safeWithdrawalStatus(withdrawal.status),
    method,
    ...(method === 'usdt' && withdrawal.network ? { methodContext: withdrawal.network } : {}),
    requestedDate: withdrawal.requestedDate,
  }
}

export async function getCustomerWebDashboard(
  userId: number,
  locale: CustomerLocale,
  env: CustomerWebEnv,
  dependencies: CustomerWebServiceDependencies = defaultDependencies,
) {
  const [balance, counts, destination, estimatedEarningsUsd] = await Promise.all([
    dependencies.getBalance(userId, env),
    dependencies.getCounts(userId, env),
    dependencies.getDestination(userId, env),
    dependencies.getEstimatedEarnings(userId, env),
  ])
  return { locale, balance: safeBalance(balance), counts, destination, estimatedEarningsUsd }
}

export async function getCustomerWebCashback(
  userId: number,
  locale: CustomerLocale,
  env: CustomerWebEnv,
  dependencies: CustomerWebServiceDependencies = defaultDependencies,
) {
  return { locale, balance: safeBalance(await dependencies.getBalance(userId, env)) }
}

export async function getCustomerWebOrders(
  userId: number,
  locale: CustomerLocale,
  page: number,
  limit: number,
  env: CustomerWebEnv,
  dependencies: CustomerWebServiceDependencies = defaultDependencies,
) {
  const result = await dependencies.getOrders(userId, page, locale, env, limit)
  return { ...result, items: result.items.map(safeOrder) }
}

export async function getCustomerWebWithdrawals(
  userId: number,
  locale: CustomerLocale,
  env: CustomerWebEnv,
  dependencies: CustomerWebServiceDependencies = defaultDependencies,
) {
  const withdrawals = await dependencies.getWithdrawals(userId, env, locale)
  return { locale, items: withdrawals.map(safeWithdrawal) }
}

export async function getCustomerWebAccount(
  userId: number,
  locale: CustomerLocale,
  env: CustomerWebEnv,
  dependencies: CustomerWebServiceDependencies = defaultDependencies,
) {
  const [balance, counts, destination] = await Promise.all([
    dependencies.getBalance(userId, env),
    dependencies.getCounts(userId, env),
    dependencies.getDestination(userId, env),
  ])
  return { locale, counts, cashback: safeBalance(balance), destination }
}
