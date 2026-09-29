import {
  reconcilePendingClaims,
  resolveAwaitingClaims,
  type ReconcilePendingClaimsResult,
  type ResolveAwaitingClaimsResult,
} from '../claims/service'
import {
  reconcileCashbackItems,
  type CashbackReconciliationResult,
} from '../cashback/service'
import type { CashbackBusinessEnv } from '../cashback/config'
import {
  syncAffiliateOrders,
  syncInvalidOrders,
  syncLifecycleOrders,
  type OrderSyncEnv,
  type OrderSyncResult,
} from '../orders/sync'
import { sql } from 'drizzle-orm'
import { createDatabase } from '../db/client'
import { cashbackClaims, cashbackItems } from '../db/schema'

export type OrderSyncJobEnv = OrderSyncEnv & CashbackBusinessEnv

export type OrderSyncJobFailure =
  | 'order_sync_failed'
  | 'claim_resolution_failed'
  | 'claim_reconciliation_failed'
  | 'cashback_reconciliation_failed'

export interface CashbackJobSummary {
  cashbackClaimsProcessed: number
  cashbackEligibleSubOrders: number
  cashbackItemsCreated: number
  cashbackItemsSettledWaitingWithdrawal: number
  cashbackItemsCancelled: number
  cashbackItemsReversed: number
  cashbackItemsRemainingPending: number
  cashbackSettlementIssues: number
}

export interface OrderSyncJobSummary extends CashbackJobSummary {
  jobSuccessful: boolean
  failure: OrderSyncJobFailure | null
  ordersFetched: number
  eligibleOrders: number
  ordersUpserted: number
  awaitingClaimsChecked: number
  claimsResolvedToPending: number
  claimsCancelled: number
  claimsExpiredUnverified: number
  claimsStillAwaiting: number
}

export interface LifecycleSyncJobSummary extends CashbackJobSummary {
  jobSuccessful: boolean
  failure: OrderSyncJobFailure | null
  ordersFetched: number
  eligibleOrders: number
  ordersUpserted: number
  pendingClaimsChecked: number
  claimsCancelled: number
  claimsStillPending: number
}

export interface ScheduledOrderWorkState {
  awaitingClaims: boolean
  pendingClaims: boolean
  pendingCashbackItems: boolean
}

export async function inspectScheduledOrderWork(
  env: OrderSyncJobEnv,
): Promise<ScheduledOrderWorkState> {
  const db = createDatabase(env)
  const result = await db.execute<{
    awaiting_claims: boolean
    pending_claims: boolean
    pending_cashback_items: boolean
  }>(sql`
    select
      exists(select 1 from ${cashbackClaims} where ${cashbackClaims.status} = 'awaiting_order') as awaiting_claims,
      exists(select 1 from ${cashbackClaims} where ${cashbackClaims.status} = 'pending') as pending_claims,
      exists(select 1 from ${cashbackItems} where ${cashbackItems.state} = 'pending') as pending_cashback_items
  `)
  const row = result.rows[0]
  if (!row || typeof row.awaiting_claims !== 'boolean' || typeof row.pending_claims !== 'boolean' || typeof row.pending_cashback_items !== 'boolean') {
    throw new Error('Scheduled order work inspection returned an invalid result.')
  }
  return {
    awaitingClaims: row.awaiting_claims,
    pendingClaims: row.pending_claims,
    pendingCashbackItems: row.pending_cashback_items,
  }
}

export interface OrderSyncJobDependencies {
  syncOrders: (env: OrderSyncEnv) => Promise<OrderSyncResult>
  resolveClaims: (
    env: OrderSyncJobEnv,
  ) => Promise<ResolveAwaitingClaimsResult>
  reconcileCashback: (
    env: OrderSyncJobEnv,
  ) => Promise<CashbackReconciliationResult>
  inspectWork: (
    env: OrderSyncJobEnv,
  ) => Promise<ScheduledOrderWorkState>
}

export interface LifecycleSyncJobDependencies {
  syncOrders: (env: OrderSyncEnv) => Promise<OrderSyncResult>
  reconcileClaims: (
    env: OrderSyncJobEnv,
  ) => Promise<ReconcilePendingClaimsResult>
  reconcileCashback: (
    env: OrderSyncJobEnv,
  ) => Promise<CashbackReconciliationResult>
  inspectWork: (
    env: OrderSyncJobEnv,
  ) => Promise<ScheduledOrderWorkState>
}

const defaultDiscoveryDependencies: OrderSyncJobDependencies = {
  syncOrders: syncAffiliateOrders,
  resolveClaims: resolveAwaitingClaims,
  reconcileCashback: reconcileCashbackItems,
  inspectWork: inspectScheduledOrderWork,
}

const defaultLifecycleDependencies: LifecycleSyncJobDependencies = {
  syncOrders: syncLifecycleOrders,
  reconcileClaims: reconcilePendingClaims,
  reconcileCashback: reconcileCashbackItems,
  inspectWork: inspectScheduledOrderWork,
}

const defaultInvalidDependencies: LifecycleSyncJobDependencies = {
  syncOrders: syncInvalidOrders,
  reconcileClaims: reconcilePendingClaims,
  reconcileCashback: reconcileCashbackItems,
  inspectWork: inspectScheduledOrderWork,
}

const emptyCashbackSummary = (): CashbackJobSummary => ({
  cashbackClaimsProcessed: 0,
  cashbackEligibleSubOrders: 0,
  cashbackItemsCreated: 0,
  cashbackItemsSettledWaitingWithdrawal: 0,
  cashbackItemsCancelled: 0,
  cashbackItemsReversed: 0,
  cashbackItemsRemainingPending: 0,
  cashbackSettlementIssues: 0,
})

const emptyCashbackResult = (): CashbackReconciliationResult => ({
  pendingClaimsProcessed: 0,
  eligibleSubOrdersProcessed: 0,
  itemsCreated: 0,
  itemsSettledWaitingWithdrawal: 0,
  itemsCancelled: 0,
  itemsReversed: 0,
  itemsRemainingPending: 0,
  settlementIssues: 0,
})

function cashbackSummary(
  result: CashbackReconciliationResult,
  syncResult?: OrderSyncResult,
): CashbackJobSummary {
  const reconciliation = syncResult?.reconciliation
  return {
    cashbackClaimsProcessed: result.pendingClaimsProcessed,
    cashbackEligibleSubOrders: result.eligibleSubOrdersProcessed,
    cashbackItemsCreated: result.itemsCreated + (reconciliation?.itemsCreated ?? 0),
    cashbackItemsSettledWaitingWithdrawal:
      result.itemsSettledWaitingWithdrawal + (reconciliation?.itemsSettled ?? 0),
    cashbackItemsCancelled: result.itemsCancelled + (reconciliation?.itemsCancelled ?? 0),
    cashbackItemsReversed: result.itemsReversed + (reconciliation?.itemsReversed ?? 0),
    cashbackItemsRemainingPending: result.itemsRemainingPending,
    cashbackSettlementIssues: result.settlementIssues + (reconciliation?.settlementIssues ?? 0),
  }
}

function emptyDiscoverySummary(
  failure: OrderSyncJobFailure,
): OrderSyncJobSummary {
  return {
    ...emptyCashbackSummary(),
    jobSuccessful: false,
    failure,
    ordersFetched: 0,
    eligibleOrders: 0,
    ordersUpserted: 0,
    awaitingClaimsChecked: 0,
    claimsResolvedToPending: 0,
    claimsCancelled: 0,
    claimsExpiredUnverified: 0,
    claimsStillAwaiting: 0,
  }
}

function emptyLifecycleSummary(
  failure: OrderSyncJobFailure,
): LifecycleSyncJobSummary {
  return {
    ...emptyCashbackSummary(),
    jobSuccessful: false,
    failure,
    ordersFetched: 0,
    eligibleOrders: 0,
    ordersUpserted: 0,
    pendingClaimsChecked: 0,
    claimsCancelled: 0,
    claimsStillPending: 0,
  }
}

export async function runOrderSyncJob(
  env: OrderSyncJobEnv,
  dependencies: OrderSyncJobDependencies =
    defaultDiscoveryDependencies,
): Promise<OrderSyncJobSummary> {
  let orderSyncResult: OrderSyncResult

  try {
    orderSyncResult = await dependencies.syncOrders(env)
  } catch {
    return emptyDiscoverySummary('order_sync_failed')
  }

  if (!orderSyncResult.aliExpressCallSuccessful) {
    return emptyDiscoverySummary('order_sync_failed')
  }

  let workState: ScheduledOrderWorkState
  try {
    workState = await dependencies.inspectWork(env)
  } catch {
    return {
      ...emptyDiscoverySummary('claim_resolution_failed'),
      ordersFetched: orderSyncResult.recordsFetched,
      eligibleOrders: orderSyncResult.eligibleRecords,
      ordersUpserted: orderSyncResult.recordsUpserted,
    }
  }

  let claimResolutionResult: ResolveAwaitingClaimsResult = {
    processed: 0,
    movedToPending: 0,
    movedToCancelled: 0,
    movedToExpiredUnverified: 0,
    remainedAwaitingOrder: 0,
  }

  if (workState.awaitingClaims) {
    try {
      claimResolutionResult = await dependencies.resolveClaims(env)
    } catch {
      return {
        ...emptyDiscoverySummary('claim_resolution_failed'),
        ordersFetched: orderSyncResult.recordsFetched,
        eligibleOrders: orderSyncResult.eligibleRecords,
        ordersUpserted: orderSyncResult.recordsUpserted,
      }
    }
  }

  let cashbackResult = emptyCashbackResult()

  if (workState.pendingClaims || workState.pendingCashbackItems || claimResolutionResult.movedToPending > 0) {
    try {
      cashbackResult = await dependencies.reconcileCashback(env)
    } catch {
      return {
        ...emptyDiscoverySummary('cashback_reconciliation_failed'),
        ordersFetched: orderSyncResult.recordsFetched,
        eligibleOrders: orderSyncResult.eligibleRecords,
        ordersUpserted: orderSyncResult.recordsUpserted,
        awaitingClaimsChecked: claimResolutionResult.processed,
        claimsResolvedToPending: claimResolutionResult.movedToPending,
        claimsCancelled: claimResolutionResult.movedToCancelled,
        claimsExpiredUnverified:
          claimResolutionResult.movedToExpiredUnverified,
        claimsStillAwaiting:
          claimResolutionResult.remainedAwaitingOrder,
      }
    }
  }

  return {
    ...cashbackSummary(cashbackResult, orderSyncResult),
    jobSuccessful: true,
    failure: null,
    ordersFetched: orderSyncResult.recordsFetched,
    eligibleOrders: orderSyncResult.eligibleRecords,
    ordersUpserted: orderSyncResult.recordsUpserted,
    awaitingClaimsChecked: claimResolutionResult.processed,
    claimsResolvedToPending: claimResolutionResult.movedToPending + (orderSyncResult.reconciliation?.claimsResolvedToPending ?? 0),
    claimsCancelled: claimResolutionResult.movedToCancelled + (orderSyncResult.reconciliation?.claimsCancelled ?? 0),
    claimsExpiredUnverified:
      claimResolutionResult.movedToExpiredUnverified,
    claimsStillAwaiting: claimResolutionResult.remainedAwaitingOrder,
  }
}

async function runLifecycleReconciliationJob(
  env: OrderSyncJobEnv,
  dependencies: LifecycleSyncJobDependencies,
): Promise<LifecycleSyncJobSummary> {
  let orderSyncResult: OrderSyncResult

  try {
    orderSyncResult = await dependencies.syncOrders(env)
  } catch {
    return emptyLifecycleSummary('order_sync_failed')
  }

  if (!orderSyncResult.aliExpressCallSuccessful) {
    return emptyLifecycleSummary('order_sync_failed')
  }

  let workState: ScheduledOrderWorkState
  try {
    workState = await dependencies.inspectWork(env)
  } catch {
    return {
      ...emptyLifecycleSummary('claim_reconciliation_failed'),
      ordersFetched: orderSyncResult.recordsFetched,
      eligibleOrders: orderSyncResult.eligibleRecords,
      ordersUpserted: orderSyncResult.recordsUpserted,
    }
  }

  if (!workState.pendingClaims && !workState.pendingCashbackItems) {
    return {
      ...cashbackSummary(emptyCashbackResult(), orderSyncResult),
      jobSuccessful: true,
      failure: null,
      ordersFetched: orderSyncResult.recordsFetched,
      eligibleOrders: orderSyncResult.eligibleRecords,
      ordersUpserted: orderSyncResult.recordsUpserted,
      pendingClaimsChecked: 0,
      claimsCancelled: orderSyncResult.reconciliation?.claimsCancelled ?? 0,
      claimsStillPending: 0,
    }
  }

  let claimReconciliationResult: ReconcilePendingClaimsResult

  try {
    claimReconciliationResult =
      await dependencies.reconcileClaims(env)
  } catch {
    return {
      ...emptyLifecycleSummary('claim_reconciliation_failed'),
      ordersFetched: orderSyncResult.recordsFetched,
      eligibleOrders: orderSyncResult.eligibleRecords,
      ordersUpserted: orderSyncResult.recordsUpserted,
    }
  }

  let cashbackResult: CashbackReconciliationResult

  try {
    cashbackResult = await dependencies.reconcileCashback(env)
  } catch {
    return {
      ...emptyLifecycleSummary('cashback_reconciliation_failed'),
      ordersFetched: orderSyncResult.recordsFetched,
      eligibleOrders: orderSyncResult.eligibleRecords,
      ordersUpserted: orderSyncResult.recordsUpserted,
      pendingClaimsChecked: claimReconciliationResult.processed,
      claimsCancelled: claimReconciliationResult.movedToCancelled,
      claimsStillPending: claimReconciliationResult.remainedPending,
    }
  }

  return {
    ...cashbackSummary(cashbackResult, orderSyncResult),
    jobSuccessful: true,
    failure: null,
    ordersFetched: orderSyncResult.recordsFetched,
    eligibleOrders: orderSyncResult.eligibleRecords,
    ordersUpserted: orderSyncResult.recordsUpserted,
    pendingClaimsChecked: claimReconciliationResult.processed,
    claimsCancelled: claimReconciliationResult.movedToCancelled + (orderSyncResult.reconciliation?.claimsCancelled ?? 0),
    claimsStillPending: claimReconciliationResult.remainedPending,
  }
}

export function runLifecycleOrderSyncJob(
  env: OrderSyncJobEnv,
  dependencies: LifecycleSyncJobDependencies =
    defaultLifecycleDependencies,
): Promise<LifecycleSyncJobSummary> {
  return runLifecycleReconciliationJob(env, dependencies)
}

export function runInvalidOrderSyncJob(
  env: OrderSyncJobEnv,
  dependencies: LifecycleSyncJobDependencies =
    defaultInvalidDependencies,
): Promise<LifecycleSyncJobSummary> {
  return runLifecycleReconciliationJob(env, dependencies)
}
