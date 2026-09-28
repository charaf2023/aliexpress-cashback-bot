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

export interface OrderSyncJobDependencies {
  syncOrders: (env: OrderSyncEnv) => Promise<OrderSyncResult>
  resolveClaims: (
    env: OrderSyncJobEnv,
  ) => Promise<ResolveAwaitingClaimsResult>
  reconcileCashback: (
    env: OrderSyncJobEnv,
  ) => Promise<CashbackReconciliationResult>
}

export interface LifecycleSyncJobDependencies {
  syncOrders: (env: OrderSyncEnv) => Promise<OrderSyncResult>
  reconcileClaims: (
    env: OrderSyncJobEnv,
  ) => Promise<ReconcilePendingClaimsResult>
  reconcileCashback: (
    env: OrderSyncJobEnv,
  ) => Promise<CashbackReconciliationResult>
}

const defaultDiscoveryDependencies: OrderSyncJobDependencies = {
  syncOrders: syncAffiliateOrders,
  resolveClaims: resolveAwaitingClaims,
  reconcileCashback: reconcileCashbackItems,
}

const defaultLifecycleDependencies: LifecycleSyncJobDependencies = {
  syncOrders: syncLifecycleOrders,
  reconcileClaims: reconcilePendingClaims,
  reconcileCashback: reconcileCashbackItems,
}

const defaultInvalidDependencies: LifecycleSyncJobDependencies = {
  syncOrders: syncInvalidOrders,
  reconcileClaims: reconcilePendingClaims,
  reconcileCashback: reconcileCashbackItems,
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

  let claimResolutionResult: ResolveAwaitingClaimsResult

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

  let cashbackResult: CashbackReconciliationResult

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
