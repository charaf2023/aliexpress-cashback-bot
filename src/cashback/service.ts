import { and, eq, inArray, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  affiliateOrders,
  cashbackClaims,
  cashbackItems,
  type CashbackItem,
  type NewCashbackItem,
} from '../db/schema'
import {
  getCashbackBusinessConfig,
  type CashbackBusinessEnv,
} from './config'
import {
  enqueueOrderInvalidNotification,
  enqueueOrderSettlementNotification,
} from '../notifications/service'

export type CashbackItemState =
  | 'pending'
  | 'settled_waiting_withdrawal'
  | 'available'
  | 'reserved_for_withdrawal'
  | 'paid'
  | 'cancelled'
  | 'reversed'

export type CashbackReconciliationEnv = DatabaseEnv &
  CashbackBusinessEnv

export interface CashbackReconciliationResult {
  pendingClaimsProcessed: number
  eligibleSubOrdersProcessed: number
  itemsCreated: number
  itemsSettledWaitingWithdrawal: number
  itemsCancelled: number
  itemsReversed: number
  itemsRemainingPending: number
  settlementIssues: number
}

interface EligibleAffiliateOrder {
  claimId: number
  subOrderId: string
  orderStatus: string
  settledCurrency: string | null
  estimatedFinishedCommission: string | null
}

function validNonNegativeDecimal(value: string | null): string | null {
  if (value === null) {
    return null
  }

  const normalized = value.trim()
  return /^\d+(?:\.\d+)?$/.test(normalized) ? normalized : null
}

function validCurrency(value: string | null): string | null {
  if (value === null) {
    return null
  }

  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

function isPendingItem(
  item: Pick<CashbackItem, 'state'>,
): boolean {
  return item.state === 'pending'
}

export async function reconcileCashbackItems(
  env: CashbackReconciliationEnv,
): Promise<CashbackReconciliationResult> {
  const config = getCashbackBusinessConfig(env)
  const db = createDatabase(env)
  const pendingClaims = await db
    .select({
      id: cashbackClaims.id,
      orderId: cashbackClaims.orderId,
    })
    .from(cashbackClaims)
    .where(eq(cashbackClaims.status, 'pending'))
  const result: CashbackReconciliationResult = {
    pendingClaimsProcessed: pendingClaims.length,
    eligibleSubOrdersProcessed: 0,
    itemsCreated: 0,
    itemsSettledWaitingWithdrawal: 0,
    itemsCancelled: 0,
    itemsReversed: 0,
    itemsRemainingPending: 0,
    settlementIssues: 0,
  }
  const eligibleOrders: EligibleAffiliateOrder[] = []

  if (pendingClaims.length > 0) {
    const claimByOrderId = new Map(
      pendingClaims.map((claim) => [claim.orderId, claim]),
    )
    const orders = await db
      .select({
        orderId: affiliateOrders.orderId,
        subOrderId: affiliateOrders.subOrderId,
        orderStatus: affiliateOrders.orderStatus,
        settledCurrency: affiliateOrders.settledCurrency,
        estimatedFinishedCommission:
          affiliateOrders.estimatedFinishedCommission,
      })
      .from(affiliateOrders)
      .where(
        and(
          inArray(
            affiliateOrders.orderId,
            pendingClaims.map((claim) => claim.orderId),
          ),
          eq(affiliateOrders.trackingId, 'bot'),
          eq(affiliateOrders.shipToCountry, 'DZ'),
        ),
      )

    for (const order of orders) {
      const claim = claimByOrderId.get(order.orderId)

      if (claim) {
        eligibleOrders.push({
          claimId: claim.id,
          subOrderId: order.subOrderId,
          orderStatus: order.orderStatus,
          settledCurrency: order.settledCurrency,
          estimatedFinishedCommission:
            order.estimatedFinishedCommission,
        })
      }
    }
  }

  result.eligibleSubOrdersProcessed = eligibleOrders.length
  const subOrderIds = eligibleOrders.map((order) => order.subOrderId)
  const existingItems =
    subOrderIds.length > 0
      ? await db
          .select()
          .from(cashbackItems)
          .where(inArray(cashbackItems.subOrderId, subOrderIds))
      : []
  const existingSubOrderIds = new Set(
    existingItems.map((item) => item.subOrderId),
  )
  const newItems: NewCashbackItem[] = eligibleOrders
    .filter(
      (order) =>
        order.orderStatus !== 'Invalid' &&
        !existingSubOrderIds.has(order.subOrderId),
    )
    .map((order) => ({
      claimId: order.claimId,
      subOrderId: order.subOrderId,
      state: 'pending',
      customerShareBps: config.customerCommissionShareBps,
    }))

  if (newItems.length > 0) {
    const insertedItems = await db
      .insert(cashbackItems)
      .values(newItems)
      .onConflictDoNothing({ target: cashbackItems.subOrderId })
      .returning({ id: cashbackItems.id })

    result.itemsCreated = insertedItems.length
  }

  const currentItems =
    subOrderIds.length > 0
      ? await db
          .select()
          .from(cashbackItems)
          .where(inArray(cashbackItems.subOrderId, subOrderIds))
      : []
  const itemBySubOrderId = new Map(
    currentItems.map((item) => [item.subOrderId, item]),
  )

  for (const order of eligibleOrders) {
    const item = itemBySubOrderId.get(order.subOrderId)

    if (!item || order.orderStatus === 'Invalid') {
      continue
    }

    if (order.orderStatus !== 'Completed Settlement') {
      if (isPendingItem(item)) {
        result.itemsRemainingPending += 1
      }
      continue
    }

    if (!isPendingItem(item)) {
      continue
    }

    const sourceCommission = validNonNegativeDecimal(
      order.estimatedFinishedCommission,
    )
    const sourceCurrency = validCurrency(order.settledCurrency)

    if (!sourceCommission || !sourceCurrency) {
      result.settlementIssues += 1
      result.itemsRemainingPending += 1
      continue
    }

    const now = new Date()
    const [settledItem] = await db
      .update(cashbackItems)
      .set({
        state: 'settled_waiting_withdrawal',
        sourceCurrency,
        sourceCommission,
        commissionBasisField: 'estimated_finished_commission',
        cashbackAmount: sql<string>`cast(${sourceCommission} as numeric) * ${item.customerShareBps} / 10000`,
        settledAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(cashbackItems.id, item.id),
          eq(cashbackItems.state, 'pending'),
        ),
      )
      .returning({ id: cashbackItems.id })

    if (settledItem) {
      result.itemsSettledWaitingWithdrawal += 1
      await enqueueOrderSettlementNotification(item.claimId, env)
    }
  }

  const invalidItems = await db
    .select({
      id: cashbackItems.id,
      state: cashbackItems.state,
      claimId: cashbackItems.claimId,
    })
    .from(cashbackItems)
    .innerJoin(
      affiliateOrders,
      eq(cashbackItems.subOrderId, affiliateOrders.subOrderId),
    )
    .where(
      and(
        eq(affiliateOrders.trackingId, 'bot'),
        eq(affiliateOrders.shipToCountry, 'DZ'),
        eq(affiliateOrders.orderStatus, 'Invalid'),
        inArray(cashbackItems.state, [
          'pending',
          'settled_waiting_withdrawal',
        ]),
      ),
    )

  for (const item of invalidItems) {
    const now = new Date()
    const nextState =
      item.state === 'pending' ? 'cancelled' : 'reversed'
    const [updatedItem] = await db
      .update(cashbackItems)
      .set({
        state: nextState,
        ...(nextState === 'cancelled'
          ? { cancelledAt: now }
          : { reversedAt: now }),
        updatedAt: now,
      })
      .where(
        and(
          eq(cashbackItems.id, item.id),
          eq(cashbackItems.state, item.state),
        ),
      )
      .returning({ state: cashbackItems.state })

    if (updatedItem?.state === 'cancelled') {
      result.itemsCancelled += 1
    } else if (updatedItem?.state === 'reversed') {
      result.itemsReversed += 1
    }
    if (updatedItem) {
      await enqueueOrderInvalidNotification(item.claimId, env)
    }
  }

  return result
}
