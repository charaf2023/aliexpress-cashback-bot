import { eq, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  affiliateOrders,
  cashbackClaims,
  cashbackItems,
} from '../db/schema'
import type { CashbackBusinessEnv } from './config'
import { reconcileStoredParentOrder } from '../orders/reconciliation'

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

export async function reconcileCashbackItems(
  env: CashbackReconciliationEnv,
): Promise<CashbackReconciliationResult> {
  const db = createDatabase(env)
  const pendingClaims = await db
    .select({
      id: cashbackClaims.id,
      orderId: cashbackClaims.orderId,
      eligibleSubOrderCount: sql<number>`(
        select count(*)::int from ${affiliateOrders}
        where ${affiliateOrders.orderId} = ${cashbackClaims.orderId}
      )`,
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
  for (const claim of pendingClaims) {
    result.eligibleSubOrdersProcessed += claim.eligibleSubOrderCount
    const reconciled = await reconcileStoredParentOrder(claim.orderId, env)
    if (!reconciled) continue
    result.itemsCreated += reconciled.itemsCreated
    result.itemsSettledWaitingWithdrawal += reconciled.itemsSettled
    result.itemsCancelled += reconciled.itemsCancelled
    result.itemsReversed += reconciled.itemsReversed
    result.settlementIssues += reconciled.settlementIssues
  }

  const [refreshed] = await db.select({ count: sql<number>`count(*)::int` }).from(cashbackItems)
    .where(eq(cashbackItems.state, 'pending'))
  result.itemsRemainingPending = refreshed?.count ?? 0

  return result
}
