import { describe, expect, it, vi } from 'vitest'
import {
  runInvalidOrderSyncJob,
  runLifecycleOrderSyncJob,
  runOrderSyncJob,
  type LifecycleSyncJobDependencies,
  type OrderSyncJobDependencies,
} from './order-sync'
import type { OrderSyncResult } from '../orders/sync'

const env = {
  DATABASE_URL: 'unused',
  ALIEXPRESS_APP_KEY: 'key',
  ALIEXPRESS_APP_SECRET: 'secret',
  CUSTOMER_COMMISSION_SHARE_PERCENT: '30',
}

function syncResult(
  reconciliation: Partial<OrderSyncResult['reconciliation']> = {},
): OrderSyncResult {
  return {
    aliExpressCallSuccessful: true,
    recordsFetched: 0,
    eligibleRecords: 0,
    recordsUpserted: 0,
    reconciliation: {
      claimsResolvedToPending: 0,
      claimsCancelled: 0,
      itemsCreated: 0,
      itemsSettled: 0,
      itemsCancelled: 0,
      itemsReversed: 0,
      settlementIssues: 0,
      warnings: 0,
      ...reconciliation,
    },
  }
}

const emptyCashback = {
  pendingClaimsProcessed: 0,
  eligibleSubOrdersProcessed: 0,
  itemsCreated: 0,
  itemsSettledWaitingWithdrawal: 0,
  itemsCancelled: 0,
  itemsReversed: 0,
  itemsRemainingPending: 0,
  settlementIssues: 0,
}

describe('scheduled order job empty-work fast paths', () => {
  it('keeps global payment discovery but skips claim scans when no claim needs work', async () => {
    const dependencies: OrderSyncJobDependencies = {
      syncOrders: vi.fn().mockResolvedValue(syncResult()),
      inspectWork: vi.fn().mockResolvedValue({ awaitingClaims: false, pendingClaims: false, pendingCashbackItems: false }),
      resolveClaims: vi.fn(),
      reconcileCashback: vi.fn(),
    }

    const result = await runOrderSyncJob(env, dependencies)

    expect(dependencies.syncOrders).toHaveBeenCalledOnce()
    expect(dependencies.inspectWork).toHaveBeenCalledOnce()
    expect(dependencies.resolveClaims).not.toHaveBeenCalled()
    expect(dependencies.reconcileCashback).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      jobSuccessful: true,
      awaitingClaimsChecked: 0,
      cashbackClaimsProcessed: 0,
    })
  })

  it('runs awaiting-claim resolution and cashback reconciliation when resolution finds an order', async () => {
    const dependencies: OrderSyncJobDependencies = {
      syncOrders: vi.fn().mockResolvedValue(syncResult()),
      inspectWork: vi.fn().mockResolvedValue({ awaitingClaims: true, pendingClaims: false, pendingCashbackItems: false }),
      resolveClaims: vi.fn().mockResolvedValue({
        processed: 1,
        movedToPending: 1,
        movedToCancelled: 0,
        movedToExpiredUnverified: 0,
        remainedAwaitingOrder: 0,
      }),
      reconcileCashback: vi.fn().mockResolvedValue(emptyCashback),
    }

    const result = await runOrderSyncJob(env, dependencies)

    expect(dependencies.resolveClaims).toHaveBeenCalledOnce()
    expect(dependencies.reconcileCashback).toHaveBeenCalledOnce()
    expect(result.claimsResolvedToPending).toBe(1)
  })

  it('still reconciles an existing pending claim without scanning awaiting claims', async () => {
    const dependencies: OrderSyncJobDependencies = {
      syncOrders: vi.fn().mockResolvedValue(syncResult()),
      inspectWork: vi.fn().mockResolvedValue({ awaitingClaims: false, pendingClaims: true, pendingCashbackItems: true }),
      resolveClaims: vi.fn(),
      reconcileCashback: vi.fn().mockResolvedValue(emptyCashback),
    }

    await runOrderSyncJob(env, dependencies)

    expect(dependencies.resolveClaims).not.toHaveBeenCalled()
    expect(dependencies.reconcileCashback).toHaveBeenCalledOnce()
  })

  it('does not hide an inconsistent pending cashback item behind the empty-claim fast path', async () => {
    const dependencies: OrderSyncJobDependencies = {
      syncOrders: vi.fn().mockResolvedValue(syncResult()),
      inspectWork: vi.fn().mockResolvedValue({ awaitingClaims: false, pendingClaims: false, pendingCashbackItems: true }),
      resolveClaims: vi.fn(),
      reconcileCashback: vi.fn().mockResolvedValue({ ...emptyCashback, itemsRemainingPending: 1 }),
    }

    const result = await runOrderSyncJob(env, dependencies)

    expect(dependencies.reconcileCashback).toHaveBeenCalledOnce()
    expect(result.cashbackItemsRemainingPending).toBe(1)
  })

  it('skips empty lifecycle helpers while preserving provider reconciliation totals', async () => {
    const dependencies: LifecycleSyncJobDependencies = {
      syncOrders: vi.fn().mockResolvedValue(syncResult({ itemsSettled: 1 })),
      inspectWork: vi.fn().mockResolvedValue({ awaitingClaims: false, pendingClaims: false, pendingCashbackItems: false }),
      reconcileClaims: vi.fn(),
      reconcileCashback: vi.fn(),
    }

    const result = await runLifecycleOrderSyncJob(env, dependencies)

    expect(dependencies.reconcileClaims).not.toHaveBeenCalled()
    expect(dependencies.reconcileCashback).not.toHaveBeenCalled()
    expect(result.cashbackItemsSettledWaitingWithdrawal).toBe(1)
  })

  it('keeps lifecycle and invalid reconciliation active for pending claims', async () => {
    const dependencies: LifecycleSyncJobDependencies = {
      syncOrders: vi.fn().mockResolvedValue(syncResult()),
      inspectWork: vi.fn().mockResolvedValue({ awaitingClaims: false, pendingClaims: true, pendingCashbackItems: true }),
      reconcileClaims: vi.fn().mockResolvedValue({ processed: 1, movedToCancelled: 0, remainedPending: 1 }),
      reconcileCashback: vi.fn().mockResolvedValue(emptyCashback),
    }

    await runLifecycleOrderSyncJob(env, dependencies)
    await runInvalidOrderSyncJob(env, dependencies)

    expect(dependencies.syncOrders).toHaveBeenCalledTimes(2)
    expect(dependencies.reconcileClaims).toHaveBeenCalledTimes(2)
    expect(dependencies.reconcileCashback).toHaveBeenCalledTimes(2)
  })
})
