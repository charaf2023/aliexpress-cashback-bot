import {
  runInvalidOrderSyncJob,
  runLifecycleOrderSyncJob,
  runOrderSyncJob,
  type OrderSyncJobEnv,
} from './order-sync'
import { sql } from 'drizzle-orm'
import { createDatabase } from '../db/client'

export const PAYMENT_DISCOVERY_CRON = '*/30 * * * *'
export const LIFECYCLE_SYNC_CRON = '7 */3 * * *'
export const INVALID_RECONCILIATION_CRON = '23 3 * * *'

export interface ScheduledJobSummary {
  jobType: 'payment_discovery' | 'lifecycle' | 'invalid'
  jobSuccessful: boolean
  failure: string | null
  ordersFetched: number
  eligibleOrders: number
  ordersUpserted: number
  awaitingClaimsChecked: number
  pendingClaimsChecked: number
  claimsResolvedToPending: number
  claimsCancelled: number
  claimsExpiredUnverified: number
  claimsStillAwaiting: number
  claimsStillPending: number
  cashbackClaimsProcessed: number
  cashbackEligibleSubOrders: number
  cashbackItemsCreated: number
  cashbackItemsSettledWaitingWithdrawal: number
  cashbackItemsCancelled: number
  cashbackItemsReversed: number
  cashbackItemsRemainingPending: number
  cashbackSettlementIssues: number
}

export async function runScheduledOrderJob(
  cron: string,
  env: OrderSyncJobEnv,
): Promise<ScheduledJobSummary> {
  if (cron === PAYMENT_DISCOVERY_CRON) {
    const result = await runOrderSyncJob(env)

    return {
      jobType: 'payment_discovery',
      jobSuccessful: result.jobSuccessful,
      failure: result.failure,
      ordersFetched: result.ordersFetched,
      eligibleOrders: result.eligibleOrders,
      ordersUpserted: result.ordersUpserted,
      awaitingClaimsChecked: result.awaitingClaimsChecked,
      pendingClaimsChecked: 0,
      claimsResolvedToPending: result.claimsResolvedToPending,
      claimsCancelled: result.claimsCancelled,
      claimsExpiredUnverified: result.claimsExpiredUnverified,
      claimsStillAwaiting: result.claimsStillAwaiting,
      claimsStillPending: 0,
      cashbackClaimsProcessed: result.cashbackClaimsProcessed,
      cashbackEligibleSubOrders: result.cashbackEligibleSubOrders,
      cashbackItemsCreated: result.cashbackItemsCreated,
      cashbackItemsSettledWaitingWithdrawal:
        result.cashbackItemsSettledWaitingWithdrawal,
      cashbackItemsCancelled: result.cashbackItemsCancelled,
      cashbackItemsReversed: result.cashbackItemsReversed,
      cashbackItemsRemainingPending:
        result.cashbackItemsRemainingPending,
      cashbackSettlementIssues: result.cashbackSettlementIssues,
    }
  }

  const result =
    cron === LIFECYCLE_SYNC_CRON
      ? await runLifecycleOrderSyncJob(env)
      : cron === INVALID_RECONCILIATION_CRON
        ? await runInvalidOrderSyncJob(env)
        : null

  if (!result) {
    throw new Error('Unsupported scheduled job.')
  }

  if (cron === INVALID_RECONCILIATION_CRON) {
    const database=createDatabase(env)
    await database.execute(sql`select * from order_reconciliation_api.scan_financial_reconciliation_findings('scheduled_invalid')`)
  }

  return {
    jobType:
      cron === LIFECYCLE_SYNC_CRON ? 'lifecycle' : 'invalid',
    jobSuccessful: result.jobSuccessful,
    failure: result.failure,
    ordersFetched: result.ordersFetched,
    eligibleOrders: result.eligibleOrders,
    ordersUpserted: result.ordersUpserted,
    awaitingClaimsChecked: 0,
    pendingClaimsChecked: result.pendingClaimsChecked,
    claimsResolvedToPending: 0,
    claimsCancelled: result.claimsCancelled,
    claimsExpiredUnverified: 0,
    claimsStillAwaiting: 0,
    claimsStillPending: result.claimsStillPending,
    cashbackClaimsProcessed: result.cashbackClaimsProcessed,
    cashbackEligibleSubOrders: result.cashbackEligibleSubOrders,
    cashbackItemsCreated: result.cashbackItemsCreated,
    cashbackItemsSettledWaitingWithdrawal:
      result.cashbackItemsSettledWaitingWithdrawal,
    cashbackItemsCancelled: result.cashbackItemsCancelled,
    cashbackItemsReversed: result.cashbackItemsReversed,
    cashbackItemsRemainingPending:
      result.cashbackItemsRemainingPending,
    cashbackSettlementIssues: result.cashbackSettlementIssues,
  }
}

export type { OrderSyncJobEnv }
