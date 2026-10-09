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
import { deliverPublicActivity } from './telegram/public-activity'
import { deliverSupportOutbox } from './support/service'
import { createDatabase } from './db/client'
import { sql } from 'drizzle-orm'
import {
  completeTelegramWebLogin,
  consumeCustomerWebHandoff,
  getCustomerSession,
  logoutCustomerSession,
  startTelegramWebLogin,
  customerAuthCookieNames,
} from './auth/http'
import type { CustomerAuthEnv } from './auth/config'
import type { PhaseARateLimitEnv } from './abuse/rate-limit'
import {
  completeGoogleWebLogin,
  getConnectedProviders,
  getPendingIdentityDecision,
  postPendingIdentityDecision,
  startGoogleWebLogin,
} from './auth/google-http'
import {
  getCustomerAccount,
  getCustomerCashback,
  getCustomerDashboard,
  getCustomerOrders,
  getCustomerWithdrawals,
} from './customer-web/http'
import {
  getCustomerOrderDetailHttp,
  getCustomerCountryHttp,
  getCustomerReplacementOptionsHttp,
  getCustomerSupportDetailHttp,
  getCustomerSupportListHttp,
  getCustomerWithdrawalOptionsHttp,
  postCustomerLocale,
  postCustomerCountry,
  postCustomerReplacement,
  postCustomerShop,
  postCustomerOrderClaim,
  postCustomerSupport,
  postCustomerSupportReply,
  postCustomerWithdrawal,
} from './customer-web/actions-http'

export { AliExpressProviderController } from './aliexpress/provider-controller'

type WorkerEnv = OrderSyncJobEnv & TelegramWebhookEnv & CustomerAuthEnv & PhaseARateLimitEnv & { ASSETS: Fetcher }

const app = new Hono<{ Bindings: WorkerEnv }>()

export function hasNamedCookie(request: Request, name: string): boolean {
  const header = request.headers.get('cookie')
  if (!header) return false
  return header.split(';').some((part) => {
    const separator = part.indexOf('=')
    return separator > 0 && part.slice(0, separator).trim() === name
      && part.slice(separator + 1).trim().length > 0
  })
}

app.get('/', (c) => {
  if (hasNamedCookie(c.req.raw, customerAuthCookieNames.session)) {
    return new Response(null, { status: 302, headers: {
      location: '/app/', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    } })
  }
  return c.env.ASSETS.fetch(c.req.raw)
})

app.get('/health', (c) => c.json({ status: 'ok' }))

app.get('/auth/telegram/start', (c) => startTelegramWebLogin(c.req.raw, c.env))
app.get('/auth/telegram/callback', (c) => completeTelegramWebLogin(c.req.raw, c.env))
app.get('/auth/google/start', (c) => startGoogleWebLogin(c.req.raw, c.env))
app.get('/auth/google/callback', (c) => completeGoogleWebLogin(c.req.raw, c.env))
app.get('/auth/identity/pending', (c) => getPendingIdentityDecision(c.req.raw, c.env))
app.get('/auth/identity/decision', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/decision/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/telegram-decision', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/telegram-decision/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/conflict', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/conflict/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/onboarding/country', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/onboarding/country/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.post('/auth/identity/decision', (c) => postPendingIdentityDecision(c.req.raw, c.env))
app.get('/auth/handoff/:token', (c) => consumeCustomerWebHandoff(c.req.raw, c.req.param('token'), c.env))
app.post('/auth/logout', (c) => logoutCustomerSession(c.req.raw, c.env))
app.get('/api/me', (c) => getCustomerSession(c.req.raw, c.env))
app.get('/api/customer/sign-in-methods', (c) => getConnectedProviders(c.req.raw, c.env))
app.get('/api/customer/dashboard', (c) => getCustomerDashboard(c.req.raw, c.env))
app.get('/api/customer/orders', (c) => getCustomerOrders(c.req.raw, c.env))
app.post('/api/customer/orders', (c) => postCustomerOrderClaim(c.req.raw, c.env))
app.get('/api/customer/cashback', (c) => getCustomerCashback(c.req.raw, c.env))
app.get('/api/customer/withdrawals', (c) => getCustomerWithdrawals(c.req.raw, c.env))
app.get('/api/customer/account', (c) => getCustomerAccount(c.req.raw, c.env))
app.post('/api/customer/shop', (c) => postCustomerShop(c.req.raw, c.env))
app.get('/api/customer/orders/:reference', (c) => getCustomerOrderDetailHttp(c.req.raw, c.req.param('reference'), c.env))
app.get('/api/customer/withdrawal-options', (c) => getCustomerWithdrawalOptionsHttp(c.req.raw, c.env))
app.post('/api/customer/withdrawals', (c) => postCustomerWithdrawal(c.req.raw, c.env))
app.get('/api/customer/replacements', (c) => getCustomerReplacementOptionsHttp(c.req.raw, c.env))
app.post('/api/customer/replacements/:reference', (c) => postCustomerReplacement(c.req.raw, c.req.param('reference'), c.env))
app.post('/api/customer/locale', (c) => postCustomerLocale(c.req.raw, c.env))
app.get('/api/customer/country', (c) => getCustomerCountryHttp(c.req.raw, c.env))
app.post('/api/customer/country', (c) => postCustomerCountry(c.req.raw, c.env))
app.get('/api/customer/support', (c) => getCustomerSupportListHttp(c.req.raw, c.env))
app.post('/api/customer/support', (c) => postCustomerSupport(c.req.raw, c.env))
app.get('/api/customer/support/:reference', (c) => getCustomerSupportDetailHttp(c.req.raw, c.req.param('reference'), c.env))
app.post('/api/customer/support/:reference/messages', (c) => postCustomerSupportReply(c.req.raw, c.req.param('reference'), c.env))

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
  const runId = crypto.randomUUID()
  const startedAt = new Date()
  const startedMs = Date.now()
  let summary: Awaited<ReturnType<typeof runScheduledOrderJob>> | null = null
  const scheduledJobType = cron === '*/10 * * * *' ? 'payment_discovery'
    : cron === '7 * * * *' ? 'lifecycle' : 'invalid'
  console.log('Scheduled synchronization started.', { run_id: runId, job_type: scheduledJobType })
  try {
    summary = await runScheduledOrderJob(cron, env)

    if (!summary.jobSuccessful) {
      console.error('Order synchronization job failed.', {
        run_id: runId,
        job_type: summary.jobType,
        failure: summary.failure,
      })
      throw new Error('Scheduled order synchronization job failed.')
    }

    console.log('Order synchronization job succeeded.', {
    run_id: runId,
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
  } catch {
    console.error('Scheduled synchronization failed.', { run_id: runId, job_type: scheduledJobType })
    throw new Error('Scheduled synchronization failed.')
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
    try {
      const delivery = await deliverSupportOutbox(env)
      console.log('Support delivery completed.', {
        messages_sent: delivery.sent,
        manual_review: delivery.manualReview,
      })
    } catch {
      console.error('Support delivery failed.', {
        error_category: 'support_delivery_runtime',
      })
    }
    try {
      const delivery = await deliverPublicActivity(env)
      console.log('Public activity delivery completed.', {
        posts_sent: delivery.sent,
        posts_pending: delivery.pending,
        manual_review: delivery.manualReview,
      })
    } catch {
      console.error('Public activity delivery failed.', {
        error_category: 'public_activity_runtime',
      })
    }
    try {
      if (!summary) {
        const db = createDatabase(env)
        await db.execute(sql`select operations_api.record_scheduled_job_run(
          ${runId}::uuid, ${scheduledJobType}, 'failed', ${startedAt}, ${Date.now() - startedMs},
          0, 0, 0, 0, 0, 0, 'runtime_failure'
        )`)
      } else {
        const db = createDatabase(env)
        await db.execute(sql`select operations_api.record_scheduled_job_run(
          ${runId}::uuid, ${summary.jobType}, ${summary.jobSuccessful ? 'succeeded' : 'failed'},
          ${startedAt}, ${Date.now() - startedMs}, ${summary.ordersFetched},
          ${summary.ordersUpserted}, ${summary.cashbackItemsCreated},
          ${summary.cashbackItemsSettledWaitingWithdrawal}, ${summary.cashbackItemsCancelled},
          ${summary.cashbackItemsReversed},
          ${summary.jobSuccessful ? null : summary.failure ?? 'runtime_failure'}
        )`)
      }
    } catch {
      // Durable run history is best-effort when PostgreSQL itself is unavailable.
      console.error('Scheduled job history could not be recorded.')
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
