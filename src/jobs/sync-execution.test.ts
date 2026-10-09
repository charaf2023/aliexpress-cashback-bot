import { describe, expect, it, vi } from 'vitest'
import {
  INVALID_RECONCILIATION_CRON,
  LIFECYCLE_SYNC_CRON,
  PAYMENT_DISCOVERY_CRON,
  type ScheduledJobSummary,
} from './scheduled'
import { runFullAliExpressSync, runLockedScheduledOrderJob } from './sync-execution'

function summary(jobType: ScheduledJobSummary['jobType'], successful = true): ScheduledJobSummary {
  return {
    jobType,
    jobSuccessful: successful,
    failure: successful ? null : 'provider_sync_failed',
    ordersFetched: 1,
    eligibleOrders: 1,
    ordersUpserted: 1,
    awaitingClaimsChecked: 0,
    pendingClaimsChecked: 0,
    claimsResolvedToPending: 0,
    claimsCancelled: 0,
    claimsExpiredUnverified: 0,
    claimsStillAwaiting: 0,
    claimsStillPending: 0,
    cashbackClaimsProcessed: 0,
    cashbackEligibleSubOrders: 0,
    cashbackItemsCreated: 0,
    cashbackItemsSettledWaitingWithdrawal: 0,
    cashbackItemsCancelled: 0,
    cashbackItemsReversed: 0,
    cashbackItemsRemainingPending: 0,
    cashbackSettlementIssues: 0,
  }
}

function environment(acquired = true) {
  const controller = {
    tryAcquireOrderSyncLease: vi.fn(async () => acquired),
    releaseOrderSyncLease: vi.fn(async () => undefined),
  }
  return {
    env: {
      ALIEXPRESS_PROVIDER_CONTROLLER: { getByName: vi.fn(() => controller) },
    } as never,
    controller,
  }
}

describe('shared AliExpress synchronization execution', () => {
  it('runs the exact three scheduled jobs through the same scheduler implementation', async () => {
    const { env, controller } = environment()
    const runScheduled = vi.fn(async (cron: string) => summary(
      cron === PAYMENT_DISCOVERY_CRON ? 'payment_discovery'
        : cron === LIFECYCLE_SYNC_CRON ? 'lifecycle' : 'invalid',
    ))
    const result = await runFullAliExpressSync(env, runScheduled as never)
    expect(result.status).toBe('completed')
    expect(runScheduled.mock.calls.map(([cron]) => cron)).toEqual([
      PAYMENT_DISCOVERY_CRON,
      LIFECYCLE_SYNC_CRON,
      INVALID_RECONCILIATION_CRON,
    ])
    expect(controller.releaseOrderSyncLease).toHaveBeenCalledOnce()
  })

  it('returns already_running without starting another provider job', async () => {
    const { env, controller } = environment(false)
    const runScheduled = vi.fn()
    await expect(runFullAliExpressSync(env, runScheduled as never)).resolves.toEqual({
      status: 'already_running', summaries: [],
    })
    expect(runScheduled).not.toHaveBeenCalled()
    expect(controller.releaseOrderSyncLease).not.toHaveBeenCalled()
  })

  it('uses the same lease for a scheduled invocation', async () => {
    const { env } = environment()
    const runScheduled = vi.fn(async () => summary('payment_discovery'))
    await expect(runLockedScheduledOrderJob(PAYMENT_DISCOVERY_CRON, env, runScheduled as never))
      .resolves.toMatchObject({ jobType: 'payment_discovery', jobSuccessful: true })
    expect(runScheduled).toHaveBeenCalledOnce()
  })

  it('does not misclassify completed reconciliation when lease release fails', async () => {
    const { env, controller } = environment()
    controller.releaseOrderSyncLease.mockRejectedValue(new Error('unavailable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const runScheduled = vi.fn(async () => summary('payment_discovery'))
    await expect(runLockedScheduledOrderJob(PAYMENT_DISCOVERY_CRON, env, runScheduled as never))
      .resolves.toMatchObject({ jobSuccessful: true })
    expect(error).toHaveBeenCalledWith(JSON.stringify({ event: 'order_sync_lease_release_failed' }))
    error.mockRestore()
  })

  it('stops the full cycle when the shared scheduler reports a failure', async () => {
    const { env } = environment()
    const runScheduled = vi.fn(async (cron: string) => summary(
      cron === PAYMENT_DISCOVERY_CRON ? 'payment_discovery' : 'lifecycle',
      cron === PAYMENT_DISCOVERY_CRON,
    ))
    const result = await runFullAliExpressSync(env, runScheduled as never)
    expect(result.status).toBe('failed')
    expect(runScheduled).toHaveBeenCalledTimes(2)
  })
})
