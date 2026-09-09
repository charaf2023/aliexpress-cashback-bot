import { Hono } from 'hono'
import {
  runScheduledOrderJob,
  type OrderSyncJobEnv,
} from './jobs/scheduled'
import {
  handleTelegramWebhook,
  type TelegramWebhookEnv,
} from './telegram/webhook'
import { deliverCustomerNotifications } from './notifications/service'

type WorkerEnv = OrderSyncJobEnv & TelegramWebhookEnv

const app = new Hono<{ Bindings: WorkerEnv }>()

app.get('/', (c) =>
  c.json({ message: 'AliExpress Cashback Bot API is running' }),
)

app.get('/health', (c) => c.json({ status: 'ok' }))

app.post('/telegram/webhook', async (c) => {
  try {
    return await handleTelegramWebhook(c.req.raw, c.env)
  } catch {
    console.error('Telegram webhook processing failed.')
    return c.json({ ok: false }, 500)
  }
})

async function executeScheduledOrderSync(
  cron: string,
  env: WorkerEnv,
): Promise<void> {
  console.log('Order synchronization job started.')
  try {
    const summary = await runScheduledOrderJob(cron, env)

    if (!summary.jobSuccessful) {
      console.error('Order synchronization job failed.', {
        job_type: summary.jobType,
        failure: summary.failure,
      })
      throw new Error('Scheduled order synchronization job failed.')
    }

    console.log('Order synchronization job succeeded.', {
    job_type: summary.jobType,
    orders_fetched: summary.ordersFetched,
    eligible_orders: summary.eligibleOrders,
    orders_upserted: summary.ordersUpserted,
    awaiting_claims_checked: summary.awaitingClaimsChecked,
    pending_claims_checked: summary.pendingClaimsChecked,
    claims_resolved_to_pending: summary.claimsResolvedToPending,
    claims_cancelled: summary.claimsCancelled,
    claims_expired_unverified: summary.claimsExpiredUnverified,
    claims_still_awaiting: summary.claimsStillAwaiting,
    claims_still_pending: summary.claimsStillPending,
    cashback_claims_processed: summary.cashbackClaimsProcessed,
    cashback_eligible_sub_orders: summary.cashbackEligibleSubOrders,
    cashback_items_created: summary.cashbackItemsCreated,
    cashback_items_settled_waiting_withdrawal:
      summary.cashbackItemsSettledWaitingWithdrawal,
    cashback_items_cancelled: summary.cashbackItemsCancelled,
    cashback_items_reversed: summary.cashbackItemsReversed,
    cashback_items_remaining_pending:
      summary.cashbackItemsRemainingPending,
    cashback_settlement_issues: summary.cashbackSettlementIssues,
    })
  } finally {
    try {
      const delivery = await deliverCustomerNotifications(env)
      console.log('Customer notification delivery completed.', {
        notifications_sent: delivery.sent,
        notifications_pending: delivery.pending,
      })
    } catch {
      console.error('Customer notification delivery failed.')
    }
  }
}

export default {
  fetch: app.fetch,
  scheduled(
    controller: ScheduledController,
    env: WorkerEnv,
    ctx: ExecutionContext,
  ) {
    ctx.waitUntil(executeScheduledOrderSync(controller.cron, env))
  },
} satisfies ExportedHandler<WorkerEnv>
