import type { AliExpressEnv } from '../aliexpress/client'
import {
  INVALID_RECONCILIATION_CRON,
  LIFECYCLE_SYNC_CRON,
  PAYMENT_DISCOVERY_CRON,
  runScheduledOrderJob,
  type OrderSyncJobEnv,
  type ScheduledJobSummary,
} from './scheduled'

const SYNC_CONTROLLER_NAME = 'cashly-primary-aliexpress-app-v1'
const SYNC_LEASE_TTL_MS = 30 * 60_000

export interface FullAliExpressSyncResult {
  status: 'completed' | 'already_running' | 'failed'
  summaries: ScheduledJobSummary[]
}

type SyncExecutionEnv = OrderSyncJobEnv & Required<Pick<AliExpressEnv, 'ALIEXPRESS_PROVIDER_CONTROLLER'>>
type ScheduledRunner = typeof runScheduledOrderJob

async function withSyncLease<T>(env: SyncExecutionEnv, work: () => Promise<T>): Promise<T | null> {
  const token = crypto.randomUUID()
  const controller = env.ALIEXPRESS_PROVIDER_CONTROLLER.getByName(SYNC_CONTROLLER_NAME)
  if (!await controller.tryAcquireOrderSyncLease(token, Date.now(), SYNC_LEASE_TTL_MS)) return null
  try {
    return await work()
  } finally {
    try {
      await controller.releaseOrderSyncLease(token)
    } catch {
      // The bounded lease will expire even if release infrastructure is
      // temporarily unavailable. Do not misclassify completed reconciliation.
      console.error(JSON.stringify({ event: 'order_sync_lease_release_failed' }))
    }
  }
}

export async function runLockedScheduledOrderJob(
  cron: string,
  env: SyncExecutionEnv,
  runScheduled: ScheduledRunner = runScheduledOrderJob,
): Promise<ScheduledJobSummary | null> {
  return withSyncLease(env, () => runScheduled(cron, env))
}

export async function runFullAliExpressSync(
  env: SyncExecutionEnv,
  runScheduled: ScheduledRunner = runScheduledOrderJob,
): Promise<FullAliExpressSyncResult> {
  const summaries = await withSyncLease(env, async () => {
    const result: ScheduledJobSummary[] = []
    for (const cron of [PAYMENT_DISCOVERY_CRON, LIFECYCLE_SYNC_CRON, INVALID_RECONCILIATION_CRON]) {
      const summary = await runScheduled(cron, env)
      result.push(summary)
      if (!summary.jobSuccessful) return result
    }
    return result
  })
  if (summaries === null) return { status: 'already_running', summaries: [] }
  return {
    status: summaries.every((summary) => summary.jobSuccessful) ? 'completed' : 'failed',
    summaries,
  }
}
