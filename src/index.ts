import { Hono, type MiddlewareHandler } from 'hono'
import { WorkerEntrypoint } from 'cloudflare:workers'
import { readSupportExceptionEvidence, type SafeSupportExceptionEvidence } from './support/exception-read'
import { getAffiliateOrdersByIds, type AffiliateOrderGetResponse } from './aliexpress/affiliate-orders'
import {
  type OrderSyncJobEnv,
} from './jobs/scheduled'
import { runFullAliExpressSync, runLockedScheduledOrderJob } from './jobs/sync-execution'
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
  resolveCustomerSession,
} from './auth/http'
import type { CustomerAuthEnv } from './auth/config'
import type { PhaseARateLimitEnv } from './abuse/rate-limit'
import {
  applyPreSessionRateLimits,
  type PhaseBLiteRateLimitEnv,
  type PreSessionRateLimitCategory,
} from './abuse/pre-session-rate-limit'
import { declaredLengthExceeds, payloadTooLargeResponse } from './http/bounded-body'
import {
  completeGoogleWebLogin,
  getConnectedProviders,
  getPendingIdentityDecision,
  IDENTITY_DECISION_BODY_BYTE_CAP,
  pendingIdentityDecisionEnvelope,
  postPendingIdentityDecision,
  startGoogleWebLogin,
} from './auth/google-http'
import {
  getCustomerAccount,
  getCustomerCashback,
  getCustomerDashboard,
  getCustomerDeals,
  getCustomerHomePromotions,
  getCustomerNotifications,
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
  postCustomerNotificationRead,
  postCustomerCountry,
  postCustomerReplacement,
  postCustomerShop,
  postCustomerOrderClaim,
  postCustomerSupport,
  postCustomerSupportReply,
  postCustomerWithdrawal,
  customerBodyByteCaps,
  customerMutationEnvelopeError,
} from './customer-web/actions-http'
import { checkFeatureControl, refreshFeatureControlSnapshot, type FeatureControlEnv } from './feature-controls/service'
import { isFeatureControlId, type FeatureControlId } from './feature-controls/registry'
import { FEATURE_CONTROL_IDS } from './feature-controls/registry'
import { readEmergencyOverrides } from './feature-controls/emergency-overrides'
import { isUnexpectedServerError, safeRouteCategory } from './observability/runtime'
import { captureWebAcquisitionHttp, appendAcquisitionCookie, captureWebAcquisitionRequest } from './acquisition/http'
import type { AcquisitionEnv } from './acquisition/service'
import { getPromoMedia } from './promotions/media'
import { postPublicShop } from './customer-web/public-shop'
import { postPublicPendingOrder, postCustomerPendingOrderResume } from './customer-web/order-handoff'
import { invalidateCustomerPromotionCaches } from './promotions/read-service'
import { fetchFeaturedPromoProducts, fetchFeaturedPromotions, type FeaturedPromoDiscoveryOutcome, type FeaturedPromoInput, type FeaturedPromoFetchResult } from './aliexpress/featured-promo'

export { AliExpressProviderController } from './aliexpress/provider-controller'
export { FeatureControlCoordinator } from './feature-controls/coordinator'

export type WorkerEnv = OrderSyncJobEnv & TelegramWebhookEnv & CustomerAuthEnv & PhaseARateLimitEnv
  & PhaseBLiteRateLimitEnv & FeatureControlEnv & AcquisitionEnv & { ASSETS: Fetcher; PROMO_MEDIA?: R2Bucket }

const app = new Hono<{ Bindings: WorkerEnv }>()
const lastWorkerErrorLog = new Map<string, number>()

app.use('*',async(c,next)=>{
  await next()
  if(!(await isUnexpectedServerError(c.res)))return
  const routeCategory=safeRouteCategory(c.req.path),now=Date.now()
  if(now-(lastWorkerErrorLog.get(routeCategory)??0)<60_000)return
  lastWorkerErrorLog.set(routeCategory,now)
  console.error(JSON.stringify({event:'worker_error',component:'main_worker',operation:routeCategory,outcome:String(c.res.status),failure_category:'http_5xx'}))
})

function preSessionRateLimit(
  categories: readonly PreSessionRateLimitCategory[],
  method?: 'GET' | 'POST',
): MiddlewareHandler<{ Bindings: WorkerEnv }> {
  return async (c, next) => {
    if (method && c.req.method !== method) return next()
    const rejected = await applyPreSessionRateLimits({ request: c.req.raw, env: c.env, categories })
    if (rejected) return rejected
    return next()
  }
}

function customerMutationPreflight(maximumBytes: number): MiddlewareHandler<{ Bindings: WorkerEnv }> {
  return async (c, next) => {
    if (c.req.method !== 'POST') return next()
    if (declaredLengthExceeds(c.req.raw, maximumBytes)) return payloadTooLargeResponse()
    const envelopeError = customerMutationEnvelopeError(c.req.raw, c.env)
    return envelopeError ?? next()
  }
}

function identityDecisionPreflight(): MiddlewareHandler<{ Bindings: WorkerEnv }> {
  return async (c, next) => {
    if (c.req.method !== 'POST') return next()
    if (declaredLengthExceeds(c.req.raw, IDENTITY_DECISION_BODY_BYTE_CAP)) return payloadTooLargeResponse()
    const envelope = pendingIdentityDecisionEnvelope(c.req.raw, c.env)
    return 'response' in envelope ? envelope.response : next()
  }
}

for (const path of ['/api/customer/shop', '/api/customer/shop/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.shop))
for (const path of ['/api/public/shop', '/api/public/shop/']) {
  app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation', 'shop'], 'POST'))
}
for (const path of ['/api/public/order-handoff', '/api/public/order-handoff/']) {
  app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation', 'order_claim'], 'POST'))
}
for (const path of ['/api/customer/order-handoff/resume', '/api/customer/order-handoff/resume/']) {
  app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation', 'order_claim'], 'POST'))
  app.use(path, customerMutationPreflight(64))
}
for (const path of ['/api/customer/orders', '/api/customer/orders/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.orderClaim))
for (const path of ['/api/customer/country', '/api/customer/country/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.country))
for (const path of ['/api/customer/locale', '/api/customer/locale/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.locale))
for (const path of ['/api/customer/support', '/api/customer/support/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.support))
for (const path of ['/api/customer/support/:reference/messages', '/api/customer/support/:reference/messages/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.supportReply))
for (const path of ['/api/customer/withdrawals', '/api/customer/withdrawals/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.withdrawal))
for (const path of ['/api/customer/replacements/:reference', '/api/customer/replacements/:reference/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.replacement))
for (const path of ['/api/customer/notifications/:id/read', '/api/customer/notifications/:id/read/']) app.use(path, customerMutationPreflight(customerBodyByteCaps.notificationRead))
for (const path of ['/auth/identity/decision', '/auth/identity/decision/']) app.use(path, identityDecisionPreflight())

app.use('/api/customer/*', preSessionRateLimit(['customer_api'], 'GET'))
app.use('/api/me', preSessionRateLimit(['customer_api'], 'GET'))
app.use('/api/me/', preSessionRateLimit(['customer_api'], 'GET'))
app.use('/api/acquisition/capture', preSessionRateLimit(['customer_api'], 'POST'))

for (const path of ['/auth/google/start', '/auth/google/start/', '/auth/telegram/start', '/auth/telegram/start/']) {
  app.use(path, preSessionRateLimit(['auth_start'], 'GET'))
}
for (const path of ['/auth/identity/decision', '/auth/identity/decision/']) {
  app.use(path, preSessionRateLimit(['identity_decision'], 'POST'))
}
for (const path of ['/api/customer/shop', '/api/customer/shop/']) {
  app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation', 'shop'], 'POST'))
}
for (const path of ['/api/customer/orders', '/api/customer/orders/']) {
  app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation', 'order_claim'], 'POST'))
}
for (const path of [
  '/api/customer/country', '/api/customer/country/',
  '/api/customer/locale', '/api/customer/locale/',
  '/api/customer/support', '/api/customer/support/',
  '/api/customer/support/:reference/messages', '/api/customer/support/:reference/messages/',
]) app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation'], 'POST'))
for (const path of [
  '/api/customer/withdrawals', '/api/customer/withdrawals/',
  '/api/customer/replacements/:reference', '/api/customer/replacements/:reference/',
]) app.use(path, preSessionRateLimit(['customer_api', 'customer_mutation', 'financial'], 'POST'))

export function hasNamedCookie(request: Request, name: string): boolean {
  const header = request.headers.get('cookie')
  if (!header) return false
  return header.split(';').some((part) => {
    const separator = part.indexOf('=')
    return separator > 0 && part.slice(0, separator).trim() === name
      && part.slice(separator + 1).trim().length > 0
  })
}

async function withWebAcquisition(
  request: Request,
  env: WorkerEnv,
  responseFactory: () => Response | Promise<Response>,
): Promise<Response> {
  let userId: number | null = null
  if (hasNamedCookie(request, customerAuthCookieNames.session)) {
    const session = await resolveCustomerSession(request, env).catch(() => null)
    if (session?.ok) userId = session.session.userId
  }
  try {
    const acquisition = await captureWebAcquisitionRequest(request, userId, env)
    const original = await responseFactory()
    const response = new Response(original.body, original)
    return appendAcquisitionCookie(response, acquisition.setCookie)
  } catch {
    console.warn('Web acquisition capture failed.', { error_category: 'acquisition_storage' })
    return responseFactory()
  }
}

app.get('/', (c) => withWebAcquisition(c.req.raw, c.env, () => {
  if (hasNamedCookie(c.req.raw, customerAuthCookieNames.session)) {
    return new Response(null, { status: 302, headers: {
      location: '/app/', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    } })
  }
  return c.env.ASSETS.fetch(c.req.raw)
}))

app.get('/health', (c) => c.json({ status: 'ok' }))

app.post('/api/acquisition/capture', async (c) => {
  let userId: number | null = null
  if (hasNamedCookie(c.req.raw, customerAuthCookieNames.session)) {
    const session = await resolveCustomerSession(c.req.raw, c.env).catch(() => null)
    if (session?.ok) userId = session.session.userId
  }
  return captureWebAcquisitionHttp(c.req.raw, userId, c.env)
})

app.get('/auth/telegram/start', (c) => startTelegramWebLogin(c.req.raw, c.env))
app.get('/auth/telegram/start/', (c) => startTelegramWebLogin(c.req.raw, c.env))
app.get('/auth/telegram/callback', (c) => completeTelegramWebLogin(c.req.raw, c.env))
app.get('/auth/google/start', (c) => startGoogleWebLogin(c.req.raw, c.env))
app.get('/auth/google/start/', (c) => startGoogleWebLogin(c.req.raw, c.env))
app.get('/auth/google/callback', (c) => completeGoogleWebLogin(c.req.raw, c.env))
app.get('/auth/identity/pending', (c) => getPendingIdentityDecision(c.req.raw, c.env))
app.get('/auth/identity/decision', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/decision/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/telegram-decision', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/telegram-decision/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/conflict', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/conflict/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/blocked', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/identity/blocked/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/onboarding/country', (c) => c.env.ASSETS.fetch(c.req.raw))
app.get('/auth/onboarding/country/', (c) => c.env.ASSETS.fetch(c.req.raw))
app.post('/auth/identity/decision', (c) => postPendingIdentityDecision(c.req.raw, c.env))
app.post('/auth/identity/decision/', (c) => postPendingIdentityDecision(c.req.raw, c.env))
app.get('/auth/handoff/:token', (c) => consumeCustomerWebHandoff(c.req.raw, c.req.param('token'), c.env))
app.post('/auth/logout', (c) => logoutCustomerSession(c.req.raw, c.env))
app.get('/api/me', (c) => getCustomerSession(c.req.raw, c.env,undefined,true))
app.get('/api/me/', (c) => getCustomerSession(c.req.raw, c.env,undefined,true))
app.get('/api/customer/sign-in-methods', (c) => getConnectedProviders(c.req.raw, c.env))
app.get('/api/customer/dashboard', (c) => getCustomerDashboard(c.req.raw, c.env))
app.get('/api/customer/home-promotions', (c) => getCustomerHomePromotions(c.req.raw, c.env))
app.get('/api/customer/deals', (c) => getCustomerDeals(c.req.raw, c.env))
app.get('/media/promotions/:image', (c) => getPromoMedia(c.req.path, c.env.PROMO_MEDIA))
app.get('/api/customer/orders', (c) => getCustomerOrders(c.req.raw, c.env))
app.post('/api/customer/orders', (c) => postCustomerOrderClaim(c.req.raw, c.env))
app.post('/api/customer/orders/', (c) => postCustomerOrderClaim(c.req.raw, c.env))
app.post('/api/customer/order-handoff/resume', (c) => postCustomerPendingOrderResume(c.req.raw, c.env))
app.post('/api/customer/order-handoff/resume/', (c) => postCustomerPendingOrderResume(c.req.raw, c.env))
app.get('/api/customer/cashback', (c) => getCustomerCashback(c.req.raw, c.env))
app.get('/api/customer/notifications', (c) => getCustomerNotifications(c.req.raw, c.env))
app.post('/api/customer/notifications/:id/read',(c)=>postCustomerNotificationRead(c.req.raw,c.req.param('id'),c.env))
app.post('/api/customer/notifications/:id/read/',(c)=>postCustomerNotificationRead(c.req.raw,c.req.param('id'),c.env))
app.get('/api/customer/withdrawals', (c) => getCustomerWithdrawals(c.req.raw, c.env))
app.get('/api/customer/account', (c) => getCustomerAccount(c.req.raw, c.env))
app.post('/api/customer/shop', (c) => postCustomerShop(c.req.raw, c.env))
app.post('/api/customer/shop/', (c) => postCustomerShop(c.req.raw, c.env))
app.post('/api/public/shop', (c) => postPublicShop(c.req.raw, c.env))
app.post('/api/public/shop/', (c) => postPublicShop(c.req.raw, c.env))
app.post('/api/public/order-handoff', (c) => postPublicPendingOrder(c.req.raw, c.env))
app.post('/api/public/order-handoff/', (c) => postPublicPendingOrder(c.req.raw, c.env))
app.get('/api/customer/orders/:reference', (c) => getCustomerOrderDetailHttp(c.req.raw, c.req.param('reference'), c.env))
app.get('/api/customer/withdrawal-options', (c) => getCustomerWithdrawalOptionsHttp(c.req.raw, c.env))
app.post('/api/customer/withdrawals', (c) => postCustomerWithdrawal(c.req.raw, c.env))
app.post('/api/customer/withdrawals/', (c) => postCustomerWithdrawal(c.req.raw, c.env))
app.get('/api/customer/replacements', (c) => getCustomerReplacementOptionsHttp(c.req.raw, c.env))
app.post('/api/customer/replacements/:reference', (c) => postCustomerReplacement(c.req.raw, c.req.param('reference'), c.env))
app.post('/api/customer/replacements/:reference/', (c) => postCustomerReplacement(c.req.raw, c.req.param('reference'), c.env))
app.post('/api/customer/locale', (c) => postCustomerLocale(c.req.raw, c.env))
app.post('/api/customer/locale/', (c) => postCustomerLocale(c.req.raw, c.env))
app.get('/api/customer/country', (c) => getCustomerCountryHttp(c.req.raw, c.env))
app.post('/api/customer/country', (c) => postCustomerCountry(c.req.raw, c.env))
app.post('/api/customer/country/', (c) => postCustomerCountry(c.req.raw, c.env))
app.get('/api/customer/support', (c) => getCustomerSupportListHttp(c.req.raw, c.env))
app.post('/api/customer/support', (c) => postCustomerSupport(c.req.raw, c.env, c.executionCtx))
app.post('/api/customer/support/', (c) => postCustomerSupport(c.req.raw, c.env, c.executionCtx))
app.get('/api/customer/support/:reference', (c) => getCustomerSupportDetailHttp(c.req.raw, c.req.param('reference'), c.env))
app.post('/api/customer/support/:reference/messages', (c) => postCustomerSupportReply(c.req.raw, c.req.param('reference'), c.env, c.executionCtx))
app.post('/api/customer/support/:reference/messages/', (c) => postCustomerSupportReply(c.req.raw, c.req.param('reference'), c.env, c.executionCtx))

app.post('/telegram/webhook', async (c) => {
  try {
    return await handleTelegramWebhook(c.req.raw, c.env)
  } catch {
    console.error(JSON.stringify({ event: 'worker_error', component: 'telegram_webhook', operation: 'process_update', outcome: 'failed', failure_category: 'runtime' }))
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
  let summary: Awaited<ReturnType<typeof runLockedScheduledOrderJob>> = null
  let skippedBecauseAlreadyRunning = false
  let skippedByBreaker = false
  const scheduledJobType = cron === '*/30 * * * *' ? 'payment_discovery'
    : cron === '7 */3 * * *' ? 'lifecycle' : 'invalid'
  console.log('Scheduled synchronization started.', { run_id: runId, job_type: scheduledJobType })
  try {
    const featureId: FeatureControlId = cron === '*/30 * * * *' ? 'SCHEDULED_PAYMENT_DISCOVERY'
      : cron === '7 */3 * * *' ? 'SCHEDULED_LIFECYCLE_SYNC' : 'SCHEDULED_INVALID_RECONCILIATION'
    const feature = await checkFeatureControl(featureId, env, 'scheduled_provider_sync')
    if (!feature.enabled) {
      skippedByBreaker = true
      console.info(JSON.stringify({
        event: 'scheduled_job_skipped_by_breaker', feature_id: featureId,
        route_category: scheduledJobType, outcome: 'skipped_disabled',
      }))
      return
    }
    summary = await runLockedScheduledOrderJob(cron, env as WorkerEnv & { ALIEXPRESS_PROVIDER_CONTROLLER: NonNullable<WorkerEnv['ALIEXPRESS_PROVIDER_CONTROLLER']> })

    if (!summary) {
      skippedBecauseAlreadyRunning = true
      console.warn(JSON.stringify({ event: 'order_sync_already_running', run_id: runId, job_type: scheduledJobType }))
      return
    }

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
    console.error(JSON.stringify({ event: 'scheduled_job_failed', component: 'scheduled_sync', operation: scheduledJobType, outcome: 'failed', failure_category: 'runtime' }))
    throw new Error('Scheduled synchronization failed.')
  } finally {
    try {
      const delivery = await deliverCustomerNotifications(env)
      console.log('Customer notification delivery completed.', {
        notifications_sent: delivery.sent,
        notifications_pending: delivery.pending,
      })
    } catch {
      console.error(JSON.stringify({ event: 'support_delivery_failed', component: 'telegram', operation: 'customer_notification_outbox', outcome: 'failed', failure_category: 'runtime' }))
    }
    try {
      const delivery = await deliverSupportOutbox(env)
      console.log('Support delivery completed.', {
        messages_sent: delivery.sent,
        manual_review: delivery.manualReview,
      })
    } catch {
      console.error(JSON.stringify({ event: 'support_delivery_failed', component: 'telegram', operation: 'support_outbox', outcome: 'failed', failure_category: 'runtime' }))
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
      if (skippedBecauseAlreadyRunning) {
        const db = createDatabase(env)
        await db.execute(sql`select operations_api.record_scheduled_job_run(
          ${runId}::uuid, ${scheduledJobType}, 'lease_busy', ${startedAt}, ${Date.now() - startedMs},
          0, 0, 0, 0, 0, 0, null
        )`)
      } else if (skippedByBreaker) {
        const db = createDatabase(env)
        await db.execute(sql`select operations_api.record_scheduled_job_run(
          ${runId}::uuid, ${scheduledJobType}, 'skipped_disabled', ${startedAt}, ${Date.now() - startedMs},
          0, 0, 0, 0, 0, 0, null
        )`)
      } else if (!summary) {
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

export class AliExpressSyncEntrypoint extends WorkerEntrypoint<WorkerEnv> {
  async invalidatePromotionCaches(): Promise<{ home: boolean; deals: boolean }> {
    return invalidateCustomerPromotionCaches()
  }

  async fetchFeaturedPromoProducts(input: FeaturedPromoInput): Promise<FeaturedPromoFetchResult> {
    return fetchFeaturedPromoProducts(input, this.env)
  }

  async checkFeaturedPromoService(correlationId: string): Promise<{ rpcReachable: true; methodAvailable: boolean; correlationId: string }> {
    const id = /^[0-9a-f-]{36}$/i.test(correlationId) ? correlationId : crypto.randomUUID()
    const methodAvailable = typeof this.fetchFeaturedPromotions === 'function'
    console.info(JSON.stringify({ event: 'FEATURED_PROMO_RPC_HEALTH', correlation_id: id, stage: 'return', method_available: methodAvailable }))
    return { rpcReachable: true, methodAvailable, correlationId: id }
  }

  async fetchFeaturedPromotions(correlationId?: string): Promise<FeaturedPromoDiscoveryOutcome & { correlationId: string }> {
    const id = correlationId && /^[0-9a-f-]{36}$/i.test(correlationId) ? correlationId : crypto.randomUUID()
    console.info(JSON.stringify({ event: 'FEATURED_PROMO_RPC_ENTER', correlation_id: id, stage: 'main_entrypoint' }))
    try {
      console.info(JSON.stringify({ event: 'FEATURED_PROMO_PROVIDER_START', correlation_id: id, stage: 'provider_call', provider_api: 'aliexpress.affiliate.featuredpromo.get' }))
      const result = await fetchFeaturedPromotions(this.env)
      if (result.ok) {
        console.info(JSON.stringify({ event: 'FEATURED_PROMO_PROVIDER_RESULT', correlation_id: id, stage: 'provider_response', provider_api: 'aliexpress.affiliate.featuredpromo.get', provider_response_code: result.providerResponseCode, request_id: result.requestId, promotion_count: result.promotions.length }))
      } else {
        console.warn(JSON.stringify({ event: 'FEATURED_PROMO_PROVIDER_RESULT', correlation_id: id, stage: result.error.stage, provider_api: 'aliexpress.affiliate.featuredpromo.get', provider_response_code: result.error.providerResponseCode, provider_response_message: result.error.providerResponseMessage, request_id: result.error.requestId, error_code: result.error.code, error_message: result.error.message }))
      }
      console.info(JSON.stringify({ event: 'FEATURED_PROMO_RPC_RETURN', correlation_id: id, stage: 'main_return', ok: result.ok }))
      return { ...result, correlationId: id }
    } catch (error) {
      console.error(JSON.stringify({ event: 'FEATURED_PROMO_RPC_THROW', correlation_id: id, stage: 'main_throw', error_type: error instanceof Error ? error.name : 'UnknownError' }))
      throw error
    }
  }

  async fetchAliExpressOrderById(orderId: string): Promise<AffiliateOrderGetResponse> {
    if (!/^\d{10,30}$/.test(orderId)) throw new Error('Invalid parent order identifier.')
    if (!(await checkFeatureControl('SINGLE_ORDER_RECHECK', this.env, 'admin_order_recheck')).enabled) {
      throw new Error('feature_temporarily_unavailable')
    }
    return (await getAffiliateOrdersByIds(this.env, orderId)).data
  }

  async syncNow(): Promise<Awaited<ReturnType<typeof runFullAliExpressSync>> | { status: 'disabled'; summaries: [] }> {
    if (!(await checkFeatureControl('MANUAL_FULL_SYNC', this.env, 'admin_manual_sync')).enabled) {
      return { status: 'disabled', summaries: [] }
    }
    if (!this.env.ALIEXPRESS_PROVIDER_CONTROLLER) {
      return Promise.resolve({ status: 'failed', summaries: [] })
    }
    return runFullAliExpressSync(this.env as WorkerEnv & {
      ALIEXPRESS_PROVIDER_CONTROLLER: NonNullable<WorkerEnv['ALIEXPRESS_PROVIDER_CONTROLLER']>
    })
  }

  async getFeatureControlDecision(featureId: string): Promise<{ featureId: FeatureControlId; enabled: boolean }> {
    if (!isFeatureControlId(featureId)) throw new Error('Unknown feature control.')
    const decision = await checkFeatureControl(featureId, this.env, 'admin_control_check')
    return { featureId, enabled: decision.enabled }
  }

  async getRuntimeHealthSnapshot(): Promise<{
    generatedAt: string
    featureControls: { source: string; unavailable: boolean; disabledCount: number; pendingExpiryCount: number }
    emergencyOverrides: ReturnType<typeof readEmergencyOverrides>
    provider: { available: boolean; rateLimits: number; exhaustedRetries: number; rejectedOverload: number } | null
    supportDelivery: { pending: number; sending: number; failed: number; manualReview: number; oldestUnresolvedAt: string | null } | null
  }> {
    const decisions = await Promise.all(FEATURE_CONTROL_IDS.map((featureId) =>
      checkFeatureControl(featureId, this.env, 'system_health')))
    const sources = new Set(decisions.map((decision) => decision.effectiveSource))
    let provider: { available: boolean; rateLimits: number; exhaustedRetries: number; rejectedOverload: number } | null = null
    try {
      const metrics = await this.env.ALIEXPRESS_PROVIDER_CONTROLLER
        ?.getByName('cashly-primary-aliexpress-app-v1').metrics()
      if (metrics) provider = {
        available: true,
        rateLimits: metrics.rateLimits,
        exhaustedRetries: metrics.exhaustedRetries,
        rejectedOverload: metrics.rejectedOverload,
      }
    } catch {
      provider = { available: false, rateLimits: 0, exhaustedRetries: 0, rejectedOverload: 0 }
    }
    let supportDelivery: { pending: number; sending: number; failed: number; manualReview: number; oldestUnresolvedAt: string | null } | null = null
    try {
      const result = await createDatabase(this.env).execute<Record<string, unknown>>(sql`
        select count(*) filter(where status='pending')::int as pending,
          count(*) filter(where status='sending')::int as sending,
          count(*) filter(where status='failed')::int as failed,
          count(*) filter(where status='manual_review')::int as manual_review,
          min(created_at) filter(where status in ('pending','sending','failed','manual_review')) as oldest_unresolved
        from public.support_delivery_outbox
      `)
      const row = result.rows[0] ?? {}
      const safeCount = (value: unknown) => {
        const parsed = Number(value ?? 0)
        return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
      }
      const oldest = row.oldest_unresolved == null ? null : new Date(String(row.oldest_unresolved))
      supportDelivery = {
        pending: safeCount(row.pending), sending: safeCount(row.sending), failed: safeCount(row.failed),
        manualReview: safeCount(row.manual_review),
        oldestUnresolvedAt: oldest && !Number.isNaN(oldest.getTime()) ? oldest.toISOString() : null,
      }
    } catch {
      // Database status is represented as unavailable without exposing connection details.
    }
    return {
      generatedAt: new Date().toISOString(),
      featureControls: {
        source: sources.has('fail_policy') ? 'fail_policy'
          : sources.has('last_known_good') ? 'last_known_good'
            : sources.has('authoritative') ? 'authoritative' : 'emergency_override',
        unavailable: sources.has('fail_policy'),
        disabledCount: decisions.filter((decision) => !decision.enabled).length,
        pendingExpiryCount: decisions.filter((decision) =>
          !decision.enabled && decision.disabledUntil !== null && Date.parse(decision.disabledUntil) > Date.now()).length,
      },
      emergencyOverrides: readEmergencyOverrides(this.env),
      provider,
      supportDelivery,
    }
  }

  async getSupportExceptionEvidence(limit: number): Promise<SafeSupportExceptionEvidence[]> {
    return readSupportExceptionEvidence(this.env, limit)
  }

  async refreshFeatureControls(): Promise<{ refreshed: true; loadedAt: number }> {
    const snapshot = await refreshFeatureControlSnapshot(this.env)
    return { refreshed: true, loadedAt: snapshot.loadedAt }
  }

  async kickSupportDelivery(): Promise<{ sent: number; manualReview: number }> {
    return deliverSupportOutbox(this.env, 5)
  }

  async kickCustomerNotificationDelivery(): Promise<{ sent: number; pending: number }> {
    return deliverCustomerNotifications(this.env, 5)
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
