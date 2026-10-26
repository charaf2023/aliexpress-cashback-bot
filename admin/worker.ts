import { Hono, type Context } from 'hono'
import { parseAliExpressOrderId } from '../src/aliexpress/order-id'
import type { AliExpressEnv } from '../src/aliexpress/client'
import { AccessIdentityUnavailableError, resolveAccessIdentity, verifyAccessJwt, type AccessConfig, type AccessIdentity, type AccessIdentityDiagnostic } from './server/auth'
import { ADMIN_CAPABILITIES, actorFromAccessIdentity, adminRoleLabel, hasCapability, isKnownAdminReader, validateActionHttpRequest, validateActionRequest, validateReason, type AdminActor, type AdminSubjectRoleConfig } from './server/action-security'
import { acknowledgeFailedNotification, retryFailedNotification } from './server/notification-actions'
import { getNotificationDetail, listNotificationActionAudit } from './server/notification-read-service'
import { getNotificationMetrics, listOperationalNotifications } from './server/notification-operations-service'
import { getOperationsOverview } from './server/operations-read-service'
import { getExceptions } from './server/exceptions-read-service'
import { parseExceptionsPageInput } from './server/exceptions-query'
import { operationsErrorDiagnostic } from './server/operations-error'
import { deriveSystemHealth } from './server/system-health'
import { parseNotificationPageInput } from './server/notification-query'
import { logAdminOperationalEvent } from './server/observability'
import { parseStartProcessingBody, startWithdrawalProcessing } from './server/withdrawal-processing'
import { parseRejectWithdrawalBody, rejectWithdrawal } from './server/withdrawal-rejection'
import { configureWithdrawalMethod, configureWithdrawalMethodPresentation, parseMethodConfigurationBody, parseMethodToggleBody, setWithdrawalMethodEnabled } from './server/payment-method-actions'
import { parseMethodPresentation } from '../src/withdrawals/method-presentation'
import { parseCustomerShareAction, parseMinimumWithdrawalAction, updateCustomerShare, updateMinimumWithdrawal } from './server/business-settings-actions'
import { parseDestinationRevealBody, revealWithdrawalAllocationDestination } from './server/destination-reveal'
import { markUsdtAllocationPaid, parseMarkUsdtAllocationPaidBody } from './server/allocation-paid-usdt'
import { markMobileAllocationPaid, parseMarkMobileAllocationPaidBody } from './server/allocation-paid-mobile'
import { markManualAllocationPaid, parseMarkManualAllocationPaidBody } from './server/allocation-paid-manual'
import { markAllocationFailed, parseMarkAllocationFailedBody } from './server/allocation-failed'
import { parseRetryFailedAllocationBody, retryFailedAllocation } from './server/allocation-retry'
import { parseReplacementRequestBody, requestAllocationReplacement } from './server/replacement-request'
import { finalizeWithdrawalPaid, parseFinalizeWithdrawalBody } from './server/withdrawal-finalization'
import { parseOrderResyncBody, resyncKnownOrder } from './server/order-resync'
import { parseManualProviderSyncBody } from './server/manual-provider-sync'
import { changeFeatureControl, listFeatureControls, parseFeatureControlChange } from './server/feature-controls'
import { adminSupportReply, adminSupportState, getAdminSupportTicket, listAdminSupportTickets, parseSupportInbox, parseSupportReply, parseSupportStateAction } from './server/support'
import{getAdminUnreadCounts,markAdminNotificationRead,markAdminSupportTicketViewed}from'./server/read-state'
import { changeAdminTeamMember, createAdminTeamMember, listAdminTeamHistory, listAdminTeamMembers, parseTeamMemberChange, parseTeamMemberCreate, resolveAdminPrincipal, type TeamRoleEnv } from './server/team-roles'
import { changeCustomerAccess, parseCustomerAccess, type CustomerAccessAction } from './server/customer-access'
import { deleteUnprocessedOrder, parseOrderDelete } from './server/order-delete'
import { parseJsonObject, readBoundedBody } from '../src/http/bounded-body'
import { deleteDraftHomePromotion, importAliExpressPromotionProducts, listHomePromotions, parsePromotionCampaignInput, readHomePromotionPreview, saveHomePromotion, setHomePromotionPublished } from './server/home-promotions'
import { parseFeaturedPromoInput, parseFeaturedPromoItems, type FeaturedPromoDiscoveryOutcome, type FeaturedPromoFetchResult, type FeaturedPromoInput } from '../src/aliexpress/featured-promo'
import { AliExpressClientError } from '../src/aliexpress/client'
import { getPromoMedia, uploadPromoMedia } from '../src/promotions/media'
import type { FeatureControlId } from '../src/feature-controls/registry'
import { parseFinancialReconciliationPageInput } from './server/financial-reconciliation-query'
import {
  getFinancialReconciliationConflict,
  listActiveFinancialReconciliationConflictsForOrder,
  listFinancialReconciliationConflicts,
} from './server/financial-reconciliation-read-service'
import {
  parseFinancialReconciliationReviewBody,
  reviewFinancialReconciliationConflict,
} from './server/financial-reconciliation-actions'
import { cancelFundingDraft, confirmFundingReceived, createFundingDraft, parseCancelFundingBody, parseConfirmFundingBody, parseCreateFundingDraftBody } from './server/funding-actions'
import { parseAnalyticsPeriod } from './server/analytics-query'
import { getBusinessAnalytics, listExpenseCategories, listExpenses, type ExpenseListInput } from './server/analytics-read-service'
import { parseChannelFunnelInput } from './server/channel-funnel-query'
import { getChannelFunnelAnalytics } from './server/channel-funnel-read-service'
import { getTreasury, parseTreasuryCurrency } from './server/treasury-read-service'
import {
  ExecutiveDashboardUnavailableError,
  getExecutiveDashboardData,
  parseExecutiveDashboardRequest,
} from './server/executive-dashboard-read-service'
import {
  correctExpense, createExpense, createExpenseCategory, parseCreateExpenseCategory,
  parseExpenseMutation, parseUpdateExpenseCategory, parseVoidExpense,
  updateExpenseCategory, voidExpense,
} from './server/expense-actions'
import {
  ADMIN_ORDER_STATUSES, ADMIN_WITHDRAWAL_STATUSES,
  getDashboardMetrics, getFundingDetail, getOrderDetail, getReadOnlySettings,
  getUserDetail, getWithdrawalDetail, listFunding, listNotifications,
  listOrders, listUsers, getTelegramCustomerMetrics, listWithdrawals, listWithdrawalPaymentMethods, listFundingCandidates,
  CUSTOMER_SUPPORT_SECTIONS, listCustomerSupportSection,
  type AdminReadEnv, type PageInput,
} from './server/read-service'

interface MainWorkerSyncBinding {
  invalidatePromotionCaches?(): Promise<{ home: boolean; deals: boolean }>
  fetchFeaturedPromoProducts?(input: FeaturedPromoInput): Promise<FeaturedPromoFetchResult>
  fetchFeaturedPromotions?(correlationId?: string): Promise<FeaturedPromoDiscoveryOutcome & { correlationId?: string }>
  checkFeaturedPromoService?(correlationId: string): Promise<{ rpcReachable: true; methodAvailable: boolean; correlationId: string }>
  fetchAliExpressOrderById(orderId: string): Promise<import('../src/aliexpress/affiliate-orders').AffiliateOrderGetResponse>
  syncNow(): Promise<{
    status:'completed'|'already_running'|'failed'|'disabled'
    summaries:Array<{
      jobSuccessful:boolean; ordersFetched:number; ordersUpserted:number
      cashbackItemsCreated:number; cashbackItemsSettledWaitingWithdrawal:number
      cashbackItemsCancelled:number; cashbackItemsReversed:number
    }>
  }>
  refreshFeatureControls(): Promise<{ refreshed: true; loadedAt: number }>
  getFeatureControlDecision(featureId: string): Promise<{ featureId: FeatureControlId; enabled: boolean }>
  kickSupportDelivery(): Promise<{ sent: number; manualReview: number }>
  kickCustomerNotificationDelivery?(): Promise<{ sent: number; pending: number }>
  getSupportExceptionEvidence(limit:number): Promise<import('../src/support/exception-read').SafeSupportExceptionEvidence[]>
  getRuntimeHealthSnapshot(): Promise<{
    generatedAt:string
    featureControls:{source:string;unavailable:boolean;disabledCount:number;pendingExpiryCount:number}
    emergencyOverrides:Array<{name:string;enabled:boolean;valid:boolean}>
    provider:{available:boolean;rateLimits:number;exhaustedRetries:number;rejectedOverload:number}|null
    supportDelivery:{pending:number;sending:number;failed:number;manualReview:number;oldestUnresolvedAt:string|null}|null
  }>
}

interface AdminBindings extends AdminReadEnv, AccessConfig, AliExpressEnv, AdminSubjectRoleConfig {
  ASSETS: Fetcher
  PROMO_MEDIA?: R2Bucket
  ADMIN_ACTIONS_DATABASE_URL?: string
  ALIEXPRESS_TRACKING_ID?: string
  FINANCIAL_RECONCILIATION_STALE_HOURS?: string
  ACQUISITION_TRACKING_ENABLED?: string
  MAIN_WORKER: MainWorkerSyncBinding
}
interface AdminVariables { accessIdentity: AccessIdentity; actionActor: AdminActor }
type AdminApp = Hono<{ Bindings: AdminBindings; Variables: AdminVariables }>

async function adminProviderFeatureEnabled(env: AdminBindings, featureId: 'SINGLE_ORDER_RECHECK'|'MANUAL_FULL_SYNC'): Promise<boolean> {
  try { return (await env.MAIN_WORKER.getFeatureControlDecision(featureId)).enabled }
  catch { return false }
}

function kickCustomerNotificationDelivery(c:{env:AdminBindings;executionCtx:{waitUntil(promise:Promise<unknown>):void}}):void {
  const worker=c.env.MAIN_WORKER
  if (!worker?.kickCustomerNotificationDelivery) return
  try {
    const requested=worker.kickCustomerNotificationDelivery()
    if (!requested || typeof requested.then !== 'function') return
    const delivery=requested.catch(()=>console.error('Customer notification delivery deferred.'))
    try { c.executionCtx.waitUntil(delivery) } catch { /* test adapter */ }
  } catch {
    console.error('Customer notification delivery deferred.')
  }
}

interface PageOptions {
  allowSearch?: boolean
  allowUser?: boolean
  statuses?: readonly string[]
  allowOrderFilters?: boolean
}

export const ADMIN_PAGE_MAX_LIMIT = 100

export function parsePageInput(url: URL, options: PageOptions = {}): PageInput | null {
  const pageText = url.searchParams.get('page') ?? '1'
  const limitText = url.searchParams.get('limit') ?? '25'
  if (!/^\d+$/.test(pageText) || !/^\d+$/.test(limitText)) return null
  const page = Number(pageText)
  const limit = Number(limitText)
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > ADMIN_PAGE_MAX_LIMIT) return null
  if (!Number.isSafeInteger((page - 1) * limit)) return null
  const search = url.searchParams.get('search')?.trim()
  if (search && (!options.allowSearch || search.length > 64)) return null
  const status = url.searchParams.get('status')?.trim()
  if (status && (!options.statuses || !options.statuses.includes(status))) return null
  const userText = url.searchParams.get('user')?.trim()
  const userId = userText ? positiveId(userText) : null
  if (userText && (!options.allowUser || userId === null)) return null
  const providerStatus = url.searchParams.get('providerStatus')?.trim()
  const cashbackState = url.searchParams.get('cashbackState')?.trim()
  const fundingState = url.searchParams.get('fundingState')?.trim()
  const withdrawalState = url.searchParams.get('withdrawalState')?.trim()
  const syncAgeText = url.searchParams.get('syncAgeHours')?.trim()
  const financiallyLockedText = url.searchParams.get('financiallyLocked')?.trim()
  const needsReviewText = url.searchParams.get('needsReview')?.trim()
  if (!options.allowOrderFilters && [providerStatus,cashbackState,fundingState,withdrawalState,syncAgeText,financiallyLockedText,needsReviewText].some(Boolean)) return null
  if (providerStatus && !['Payment Completed','Buyer Confirmed Receipt','Completed Settlement','Invalid'].includes(providerStatus)) return null
  if (cashbackState && !['pending','settled_waiting_withdrawal','available','reserved_for_withdrawal','paid','cancelled','reversed'].includes(cashbackState)) return null
  if (fundingState && !['draft','confirmed','cancelled'].includes(fundingState)) return null
  if (withdrawalState && !ADMIN_WITHDRAWAL_STATUSES.includes(withdrawalState as typeof ADMIN_WITHDRAWAL_STATUSES[number])) return null
  if (syncAgeText && (!/^\d+$/.test(syncAgeText) || Number(syncAgeText) > 24 * 3650)) return null
  if (financiallyLockedText && !['true','false'].includes(financiallyLockedText)) return null
  if (needsReviewText && !['true','false'].includes(needsReviewText)) return null
  return {
    page,
    limit,
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(userId ? { userId } : {}),
    ...(providerStatus ? { providerStatus } : {}),
    ...(cashbackState ? { cashbackState } : {}),
    ...(fundingState ? { fundingState } : {}),
    ...(withdrawalState ? { withdrawalState } : {}),
    ...(syncAgeText ? { syncAgeHours: Number(syncAgeText) } : {}),
    ...(financiallyLockedText ? { financiallyLocked: financiallyLockedText === 'true' } : {}),
    ...(needsReviewText ? { needsReview: needsReviewText === 'true' } : {}),
  }
}

function positiveId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) ? id : null
}

export const EXPENSE_LIST_MAX_LIMIT = ADMIN_PAGE_MAX_LIMIT
export const EXPENSE_LIST_STATUSES = ['active','voided','superseded'] as const
export const EXPENSE_LIST_TYPES = ['fixed','variable','one_time'] as const

export function parseExpenseListInput(url: URL): ExpenseListInput | null {
  const page = parsePageInput(url, { allowSearch: true, statuses: EXPENSE_LIST_STATUSES })
  if (!page) return null
  const startText = url.searchParams.get('start')
  const endText = url.searchParams.get('end')
  const asIso = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value ? null : undefined
  const start = asIso(startText), end = asIso(endText)
  if (start === null || end === null || (start && end && start >= end)) return null
  const category = url.searchParams.get('category')?.trim()
  const expenseType = url.searchParams.get('type')?.trim()
  const status = page.status
  const campaign = url.searchParams.get('campaign')?.trim()
  if (category && !/^[a-z][a-z0-9_]{1,49}$/.test(category)) return null
  if (expenseType && !EXPENSE_LIST_TYPES.includes(expenseType as typeof EXPENSE_LIST_TYPES[number])) return null
  if (campaign && (campaign.length > 120 || /[\u0000-\u001f\u007f]/.test(campaign))) return null
  return { page:page.page,limit:page.limit,...(page.search?{search:page.search}:{}),...(start?{start}:{}),...(end?{end}:{}),...(category?{category}:{}),...(expenseType?{expenseType}:{}),...(status?{status}:{}),...(campaign?{campaign}:{}) }
}

export function createAdminApp(
  accessVerifier: typeof verifyAccessJwt = verifyAccessJwt,
  identityResolver: typeof resolveAccessIdentity = resolveAccessIdentity,
  principalResolver: typeof resolveAdminPrincipal = resolveAdminPrincipal,
  useDatabasePrincipals = false,
): AdminApp {
  const app: AdminApp = new Hono()
  app.use('*', async (c, next) => {
    await next()
    c.header('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://cash-ly.com https://ae01.alicdn.com https://ae-pic-a1.aliexpress-media.com data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://cash-ly.com`)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Frame-Options', 'DENY')
  })
  app.get('/api/health', (c) => c.json({ status: 'ok', service: 'aliexpress-cashback-admin' }))

  app.use('/api/admin/*', async (c, next) => {
    const token = c.req.header('Cf-Access-Jwt-Assertion')
    if (!token) return c.json({ error: 'unauthenticated' }, 401)
    let verifiedIdentity: AccessIdentity
    try {
      verifiedIdentity = await accessVerifier(token, c.env)
    } catch {
      return c.json({ error: 'unauthenticated' }, 401)
    }
    let identity: AccessIdentity
    const diagnosticState: { last: AccessIdentityDiagnostic | null } = { last: null }
    let accessContext: Pick<CloudflareAccessContext, 'getIdentity'> | undefined
    try {
      accessContext = (c.executionCtx as { access?: Pick<CloudflareAccessContext, 'getIdentity'> }).access
    } catch {
      // Hono's in-process request helper has no runtime execution context.
    }
    try {
      identity = await identityResolver(c.req.raw, verifiedIdentity, c.env, {
        assertionToken: token,
        access: accessContext,
        onDiagnostic: (diagnostic) => { diagnosticState.last = diagnostic },
      })
    } catch (error) {
      const diagnostic = diagnosticState.last ?? {
        source: accessContext ? 'ctx_access' : 'identity_endpoint',
        ctxAccessPresent: Boolean(accessContext),
        authorizationCookiePresent: /(?:^|;\s*)CF_Authorization=/.test(c.req.header('cookie') ?? ''),
        issuerHostname: 'configuration_unavailable',
        endpointStatus: error instanceof AccessIdentityUnavailableError ? error.endpointStatus : null,
        category: error instanceof AccessIdentityUnavailableError ? error.category : 'unexpected_identity_error',
        verifiedJwtHasEmail: Boolean(verifiedIdentity.email),
        fullIdentityHasGroups: false,
      }
      console.warn(JSON.stringify({ event: 'admin.access_identity_unavailable', ...diagnostic }))
      return c.json({ error: 'identity_unavailable' }, 503)
    }
    if (c.req.path === '/api/admin/me' && diagnosticState.last) {
      console.info(JSON.stringify({ event: 'admin.access_identity_resolved', ...diagnosticState.last }))
    }
    let actor: AdminActor
    if (useDatabasePrincipals && /^postgres(?:ql)?:\/\//i.test(c.env.ADMIN_ACTIONS_DATABASE_URL?.trim()??'')) {
      try { actor = await principalResolver(identity,c.env as TeamRoleEnv) ?? {subject:identity.subject??'unknown',email:identity.email,roles:[],authenticatedAt:null} }
      catch { return c.json({error:'authorization_unavailable'},503) }
    } else if (useDatabasePrincipals) return c.json({error:'authorization_unavailable'},503)
    else actor = actorFromAccessIdentity(identity, c.env)
    if (!isKnownAdminReader(actor)) return c.json({ error: 'forbidden' }, 403)
    c.set('accessIdentity', identity)
    c.set('actionActor', actor)
    await next()
  })

  app.get('/api/admin/me', async(c) => {
    const identity = c.get('accessIdentity')
    const actor = c.get('actionActor')
    let unreadCounts={notifications:0,support:0};try{unreadCounts=await getAdminUnreadCounts(actor.subject,c.env)}catch{console.error('Admin unread counts unavailable.')}
    return c.json({
      identity: { email: identity.email },
      roles: actor.roles,
      roleLabel: adminRoleLabel(actor),
      capabilities: ADMIN_CAPABILITIES.filter((capability) => hasCapability(actor, capability)),
      unreadCounts,
    })
  })
  app.get('/api/admin/home-promotions', async (c) => {
    if (!hasCapability(c.get('actionActor'), 'promotions_manage')) return c.json({ error: 'forbidden' }, 403)
    try { return c.json(await listHomePromotions(c.env, c.env.PROMO_MEDIA)) }
    catch { return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/home-promotions/:id/preview', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const id = positiveId(c.req.param('id'))
    if (id === null) return c.json({ error: 'invalid_request' }, 400)
    try {
      const preview = await readHomePromotionPreview(id, c.env)
      if (!preview) return c.json({ error: 'not_found' }, 404)
      c.header('Cache-Control', 'private, no-store')
      return c.json(preview)
    } catch { return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/promotion-media/:image', async (c) => {
    if (!hasCapability(c.get('actionActor'), 'promotions_manage')) return c.json({ error: 'forbidden' }, 403)
    const response = await getPromoMedia(`/media/promotions/${c.req.param('image')}`, c.env.PROMO_MEDIA)
    response.headers.set('cache-control', 'private, no-store')
    return response
  })
  app.post('/api/admin/actions/home-promotions', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const bounded = await readBoundedBody(c.req.raw, 100 * 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    const parsed = parsePromotionCampaignInput(parseJsonObject(bounded.bytes))
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    try {
      const existing = parsed.id === null ? null : (await listHomePromotions(c.env)).campaigns.find((item) => item.id === parsed.id)
      if (parsed.id !== null && !existing) return c.json({ error: 'not_found' }, 404)
      if (parsed.published !== (existing?.published ?? false)) return c.json({ error: 'publication_action_required' }, 409)
      const saved = await saveHomePromotion(parsed, actor.subject, c.env)
      if (!saved) return c.json({ error: 'stale_promotion_version' }, 409)
      return c.json(saved)
    } catch { return c.json({ error: 'unavailable' }, 503) }
  })
  app.post('/api/admin/actions/home-promotions/:id/publication', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const id = positiveId(c.req.param('id'))
    if (id === null) return c.json({ error: 'invalid_request' }, 400)
    const bounded = await readBoundedBody(c.req.raw, 4 * 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    const body = parseJsonObject(bounded.bytes)
    if (!body || Object.keys(body).length !== 1 || typeof body.published !== 'boolean') return c.json({ error: 'invalid_request' }, 400)
    try {
      const result = await setHomePromotionPublished(id, body.published, actor.subject, c.env, c.env.PROMO_MEDIA)
      if (!result.ok) {
        if (result.reason === 'not_found') return c.json({ error: 'not_found' }, 404)
        if (result.reason === 'stale_version') return c.json({ error: 'stale_promotion_version' }, 409)
        return c.json({ error: result.reason, blockers: result.blockers ?? [] }, 422)
      }
      return c.json(result)
    } catch {
      console.error(JSON.stringify({ event: 'promotion_publication_failed', campaign_id: id, reason: 'database_or_runtime_failure' }))
      return c.json({ error: 'publication_failed', message: 'The publication could not be saved. No campaign state was changed; refresh and try again.' }, 503)
    }
  })
  app.post('/api/admin/actions/home-promotions/featured-promo/health', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const bounded = await readBoundedBody(c.req.raw, 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    if (parseJsonObject(bounded.bytes) === null) return c.json({ error: 'invalid_request' }, 400)
    const correlationId = crypto.randomUUID()
    c.header('Cache-Control', 'private, no-store')
    try {
      if (!c.env.MAIN_WORKER.checkFeaturedPromoService) {
        console.error(JSON.stringify({ event: 'FEATURED_PROMO_RPC_FAILURE', correlation_id: correlationId, stage: 'health_method_unavailable', error_type: 'MethodUnavailable' }))
        return c.json({ ok: false, error: { code: 'MAIN_RPC_METHOD_UNAVAILABLE', message: 'The Main Worker Featured Promotions method is unavailable.', correlationId } }, 503)
      }
      const health = await c.env.MAIN_WORKER.checkFeaturedPromoService(correlationId)
      const methodAvailable = health.rpcReachable === true && health.methodAvailable === true
      console.info(JSON.stringify({ event: 'FEATURED_PROMO_RPC_SUCCESS', correlation_id: correlationId, stage: 'health_check', rpc_reachable: health.rpcReachable === true, method_available: methodAvailable }))
      return c.json({ ok: methodAvailable, rpcReachable: health.rpcReachable === true, methodAvailable, correlationId })
    } catch (error) {
      console.error(JSON.stringify({ event: 'FEATURED_PROMO_RPC_FAILURE', correlation_id: correlationId, stage: 'health_binding_call', error_type: error instanceof Error ? error.name : 'UnknownError' }))
      return c.json({ ok: false, rpcReachable: false, methodAvailable: false, error: { code: 'MAIN_RPC_CALL_FAILED', message: 'The Main Worker service binding could not be reached.', correlationId } }, 503)
    }
  })
  app.post('/api/admin/actions/home-promotions/featured-promo/discover', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const bounded = await readBoundedBody(c.req.raw, 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    if (parseJsonObject(bounded.bytes) === null) return c.json({ error: 'invalid_request' }, 400)
    const correlationId = crypto.randomUUID()
    c.header('Cache-Control', 'private, no-store')
    console.info(JSON.stringify({ event: 'FEATURED_PROMO_RPC_START', correlation_id: correlationId, stage: 'admin_binding_call', provider_api: 'aliexpress.affiliate.featuredpromo.get' }))
    try {
      if (!c.env.MAIN_WORKER.fetchFeaturedPromotions) {
        console.error(JSON.stringify({ event: 'FEATURED_PROMO_RPC_FAILURE', correlation_id: correlationId, stage: 'binding_method_unavailable', error_type: 'MethodUnavailable' }))
        return c.json({ ok: false, error: { code: 'MAIN_RPC_METHOD_UNAVAILABLE', message: 'Featured Promotions service is unavailable. The Main Worker RPC method is not available.', correlationId } }, 503)
      }
      const result = await c.env.MAIN_WORKER.fetchFeaturedPromotions(correlationId)
      if (!result.ok) {
        const diagnosticText = `${result.error.code} ${result.error.providerResponseCode ?? ''} ${result.error.providerResponseMessage ?? ''}`.toLowerCase()
        const code = result.error.stage === 'response_parser' ? 'PROVIDER_PARSE_ERROR'
          : /permission|forbidden|not allowed/.test(diagnosticText) ? 'PROVIDER_PERMISSION_ERROR'
            : /deprecated|not supported|unknown api|api unavailable/.test(diagnosticText) ? 'PROVIDER_API_DEPRECATED_OR_UNAVAILABLE'
              : /rate.?limit|too many requests/.test(diagnosticText) ? 'PROVIDER_RATE_LIMIT'
                : /auth|signature|app.?key|credential/.test(diagnosticText) ? 'PROVIDER_AUTH_ERROR'
                  : result.error.stage === 'aliExpress_client' ? 'NETWORK_ERROR' : 'UNKNOWN_PROVIDER_ERROR'
        console.warn(JSON.stringify({ event: 'FEATURED_PROMO_RPC_SUCCESS', correlation_id: correlationId, stage: 'provider_result_failure', error_code: code, provider_api: 'aliexpress.affiliate.featuredpromo.get', provider_response_code: result.error.providerResponseCode, provider_response_message: result.error.providerResponseMessage, request_id: result.error.requestId }))
        return c.json({ ok: false, error: { code, message: result.error.message, correlationId } }, 502)
      }
      console.info(JSON.stringify({ event: 'FEATURED_PROMO_RPC_SUCCESS', correlation_id: correlationId, stage: 'rpc_return', provider_api: 'aliexpress.affiliate.featuredpromo.get', provider_response_code: result.providerResponseCode, request_id: result.requestId, promotion_count: result.promotions.length }))
      return c.json({ ok: true, promotions: result.promotions, providerResponseCode: result.providerResponseCode, correlationId: result.correlationId ?? correlationId, refreshedAt: new Date().toISOString() })
    } catch (error) {
      console.error(JSON.stringify({ event: 'FEATURED_PROMO_RPC_FAILURE', correlation_id: correlationId, stage: 'admin_binding_call', provider_api: 'aliexpress.affiliate.featuredpromo.get', error_type: error instanceof Error ? error.name : 'UnknownError' }))
      return c.json({ ok: false, error: { code: 'MAIN_RPC_CALL_FAILED', message: 'Featured Promotions service is unavailable. The Main Worker RPC call failed before a provider result was returned.', correlationId } }, 503)
    }
  })
  app.post('/api/admin/actions/home-promotions/featured-promo/fetch', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const bounded = await readBoundedBody(c.req.raw, 8 * 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    const input = parseFeaturedPromoInput(parseJsonObject(bounded.bytes))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try {
      const fetchProvider = c.env.MAIN_WORKER.fetchFeaturedPromoProducts
      if (!fetchProvider) return c.json({ error: 'provider_unavailable', message: 'The Main Worker provider integration is unavailable. No campaign data was changed.' }, 503)
      const result = await fetchProvider(input)
      c.header('Cache-Control', 'private, no-store')
      return c.json(result)
    } catch (error) {
      const code = error instanceof AliExpressClientError ? error.kind : 'provider_error'
      const message = code === 'rate_limited' ? 'AliExpress rate limit reached. Wait before fetching again.'
        : code === 'timeout' ? 'AliExpress did not respond in time. No campaign data was changed.'
          : code === 'coordinator_unavailable' ? 'AliExpress coordination is unavailable. No campaign data was changed.'
            : 'AliExpress could not return promotion products. Check the filter and provider configuration.'
      return c.json({ error: 'featured_promo_fetch_failed', code, message }, 502)
    }
  })
  app.post('/api/admin/actions/home-promotions/:id/featured-promo/import', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const id = positiveId(c.req.param('id'))
    if (id === null) return c.json({ error: 'invalid_request' }, 400)
    const bounded = await readBoundedBody(c.req.raw, 100 * 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    const body = parseJsonObject(bounded.bytes)
    if (!body || Object.keys(body).some(key => !['expectedVersion','items'].includes(key))
      || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) return c.json({ error: 'invalid_request' }, 400)
    const items = parseFeaturedPromoItems(body.items)
    if (!items || items.length < 1 || items.length > 30) return c.json({ error: 'invalid_request', message: 'Select between 1 and 30 products for this campaign.' }, 400)
    try {
      const result = await importAliExpressPromotionProducts(id, Number(body.expectedVersion), items, actor.subject, c.env)
      if (!result.ok) return c.json({ error: result.reason }, result.reason === 'not_found' ? 404 : 409)
      let cacheInvalidated = false
      if (result.campaignLive && (result.importedNew > 0 || result.updated > 0)) {
        try {
          const cleared = await c.env.MAIN_WORKER.invalidatePromotionCaches?.()
          cacheInvalidated = cleared?.deals === true
        } catch { /* shared cache TTL remains the fallback */ }
      }
      return c.json({ ...result, cacheInvalidated, cacheNote: cacheInvalidated ? 'Shared campaign/deals cache invalidation requested.' : 'Existing shared cache expires within 5 minutes.' })
    } catch {
      return c.json({ error: 'promotion_import_failed', message: 'Products could not be imported. Refresh the campaign and try again.' }, 503)
    }
  })
  app.post('/api/admin/actions/home-promotions/:id/delete', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'promotions_manage') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const id = positiveId(c.req.param('id'))
    if (id === null) return c.json({ error: 'invalid_request' }, 400)
    const bounded = await readBoundedBody(c.req.raw, 4 * 1024).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    const body = parseJsonObject(bounded.bytes)
    if (!body || Object.keys(body).some(key => !['expectedVersion','confirmationName'].includes(key))
      || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1
      || typeof body.confirmationName !== 'string' || body.confirmationName.length < 1 || body.confirmationName.length > 120) return c.json({ error: 'invalid_request' }, 400)
    try {
      const result = await deleteDraftHomePromotion(id, Number(body.expectedVersion), body.confirmationName, actor.subject, c.env)
      if (!result.ok) return c.json({ error: result.reason }, result.reason === 'not_found' ? 404 : 409)
      return c.json(result)
    } catch { return c.json({ error: 'campaign_delete_failed', message: 'Campaign could not be deleted. No other campaign state was changed.' }, 503) }
  })
  app.post('/api/admin/actions/promotion-media', async (c) => {
    if (!hasCapability(c.get('actionActor'), 'promotions_manage')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin, ['image/jpeg', 'image/png', 'image/webp'])
    if (!http.ok) return c.json({ error: http.error }, 403)
    try { return await uploadPromoMedia(c.req.raw, c.env.PROMO_MEDIA) }
    catch { return c.json({ error: 'media_unavailable' }, 503) }
  })
  app.get('/api/admin/team',async(c)=>{
    const actor=c.get('actionActor');if(!hasCapability(actor,'team_roles_manage'))return c.json({error:'forbidden'},403)
    const page=Number(new URL(c.req.url).searchParams.get('page')??'1');if(!Number.isSafeInteger(page)||page<1)return c.json({error:'invalid_request'},400)
    try{return c.json({...await listAdminTeamMembers(page,c.env),canManage:true})}catch{return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/team/:id/history',async(c)=>{
    const actor=c.get('actionActor');if(!hasCapability(actor,'team_roles_manage'))return c.json({error:'forbidden'},403)
    const id=positiveId(c.req.param('id'));if(id===null)return c.json({error:'invalid_request'},400)
    try{return c.json(await listAdminTeamHistory(id,c.env))}catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/team',async(c)=>{
    const actor=c.get('actionActor');if(!hasCapability(actor,'team_roles_manage')||actor.roles[0]!=='owner')return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    const bounded=await readBoundedBody(c.req.raw,4*1024).catch(()=>null);if(!bounded)return c.json({error:'invalid_request'},400);if(!bounded.ok)return c.json({error:'payload_too_large'},413)
    const parsed=parseTeamMemberCreate(parseJsonObject(bounded.bytes));if(!parsed)return c.json({error:'invalid_request'},400)
    try{const result=await createAdminTeamMember(parsed,{subject:actor.subject,email:actor.email,role:'owner',requestId:crypto.randomUUID()},c.env);return c.json({status:result?.result_code,principalId:Number(result?.principal_id),version:Number(result?.version)})}catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/team/:id',async(c)=>{
    const actor=c.get('actionActor');if(!hasCapability(actor,'team_roles_manage')||actor.roles[0]!=='owner')return c.json({error:'forbidden'},403)
    const id=positiveId(c.req.param('id'));if(id===null)return c.json({error:'invalid_request'},400)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    const bounded=await readBoundedBody(c.req.raw,4*1024).catch(()=>null);if(!bounded)return c.json({error:'invalid_request'},400);if(!bounded.ok)return c.json({error:'payload_too_large'},413)
    const parsed=parseTeamMemberChange(parseJsonObject(bounded.bytes));if(!parsed)return c.json({error:'invalid_request'},400)
    try{const result=await changeAdminTeamMember(id,parsed,{subject:actor.subject,email:actor.email,role:'owner',requestId:crypto.randomUUID()},c.env);if(result?.result_code==='stale')return c.json({error:'stale_admin_principal_version',currentVersion:Number(result.version)},409);if(['last_owner','invalid_state'].includes(String(result?.result_code)))return c.json({error:result?.result_code},409);if(result?.result_code==='not_found')return c.json({error:'not_found'},404);return c.json({status:result?.result_code,role:result?.resulting_role,state:result?.resulting_state,version:Number(result?.version)})}catch{return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/operations', async (c) => {
    const actor=c.get('actionActor')
    if (!isKnownAdminReader(actor)) return c.json({error:'forbidden'},403)
    try {
      const [overview,runtime]=await Promise.all([
        getOperationsOverview(c.env),
        c.env.MAIN_WORKER.getRuntimeHealthSnapshot().catch(()=>null),
      ])
      return c.json({ ...overview, runtime, systemHealth:deriveSystemHealth(overview.facts,runtime), canSync: hasCapability(actor, 'provider_sync') })
    }
    catch (error) {
      console.error(JSON.stringify(operationsErrorDiagnostic(error)))
      return c.json({error:'unavailable',database:{status:'critical'}},503)
    }
  })
  app.get('/api/admin/exceptions', async (c) => {
    const actor=c.get('actionActor')
    const visibility={
      financial:hasCapability(actor,'exceptions_financial_view'),
      operations:hasCapability(actor,'exceptions_operations_view'),
      support:hasCapability(actor,'exceptions_support_view'),
    }
    if(!visibility.financial&&!visibility.operations&&!visibility.support)return c.json({error:'forbidden'},403)
    const input=parseExceptionsPageInput(new URL(c.req.url))
    if(!input)return c.json({error:'invalid_request'},400)
    try{return c.json(await getExceptions(input,visibility,c.env))}
    catch{console.error(JSON.stringify({event:'admin.exceptions_read_failed'}));return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/feature-controls', async (c) => {
    try {
      return c.json({
        controls: await listFeatureControls(c.env),
        canManage: hasCapability(c.get('actionActor'), 'system_controls_manage'),
      })
    } catch {
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.get('/api/admin/support', async (c) => {
    const input=parseSupportInbox(new URL(c.req.url))
    if(!input)return c.json({error:'invalid_request'},400)
    try{const actor=c.get('actionActor');return c.json({...await listAdminSupportTickets(input,actor.subject,c.env),canManage:hasCapability(actor,'support_manage')})}
    catch{return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/support/:reference',async(c)=>{
    const after=Number(new URL(c.req.url).searchParams.get('after')??'0')
    if(!Number.isSafeInteger(after)||after<0)return c.json({error:'invalid_request'},400)
    try{const result=await getAdminSupportTicket(c.req.param('reference'),after,c.env);return result?c.json({...result,canManage:hasCapability(c.get('actionActor'),'support_manage')}):c.json({error:'not_found'},404)}
    catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/read-state/support/:reference',async c=>{
    const actor=c.get('actionActor'),http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    const bounded=await readBoundedBody(c.req.raw,128).catch(()=>null);if(!bounded||!bounded.ok)return c.json({error:'invalid_request'},bounded?413:400)
    const body=parseJsonObject(bounded.bytes),boundary=body&&Object.keys(body).length===1?Number(body.throughCustomerMessageId):NaN
    if(!Number.isSafeInteger(boundary)||boundary<1)return c.json({error:'invalid_request'},400)
    try{if(!await markAdminSupportTicketViewed(c.req.param('reference'),boundary,actor.subject,c.env))return c.json({error:'not_found'},404);return c.json({status:'read',unreadCounts:await getAdminUnreadCounts(actor.subject,c.env)})}catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/support/:reference/reply',async(c)=>{
    const actor=c.get('actionActor');if(!hasCapability(actor,'support_manage'))return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    const bounded=await readBoundedBody(c.req.raw,8*1024).catch(()=>null);if(!bounded)return c.json({error:'invalid_request'},400);if(!bounded.ok)return c.json({error:'payload_too_large'},413)
    const parsed=parseSupportReply(parseJsonObject(bounded.bytes));if(!parsed)return c.json({error:'invalid_request'},400)
    try{const result=await adminSupportReply(c.req.param('reference'),parsed,{subject:actor.subject,email:actor.email,role:actor.roles[0]==='owner'?'operations':actor.roles[0],requestId:crypto.randomUUID()},c.env);if(!result)return c.json({error:'unavailable'},503);if(result.result_code==='not_found')return c.json({error:'not_found'},404);if(result.result_code==='closed')return c.json({error:'closed'},409)
      const delivery=c.env.MAIN_WORKER.kickSupportDelivery().catch(()=>console.error('Admin support delivery deferred.'))
      try{c.executionCtx.waitUntil(delivery)}catch{/* test adapter without ExecutionContext */}
      return c.json({status:result.result_code,ticketStatus:result.resulting_status,messageSequence:Number(result.message_sequence)})
    }catch{return c.json({error:'unavailable'},503)}
  })
  for(const action of ['close','reopen'] as const)app.post(`/api/admin/actions/support/:reference/${action}`,async(c)=>{
    const actor=c.get('actionActor');if(!hasCapability(actor,'support_manage'))return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    const bounded=await readBoundedBody(c.req.raw,4*1024).catch(()=>null);if(!bounded)return c.json({error:'invalid_request'},400);if(!bounded.ok)return c.json({error:'payload_too_large'},413)
    const parsed=parseSupportStateAction(parseJsonObject(bounded.bytes));if(!parsed)return c.json({error:'invalid_request'},400)
    try{const result=await adminSupportState(action,c.req.param('reference'),parsed,{subject:actor.subject,email:actor.email,role:actor.roles[0]==='owner'?'operations':actor.roles[0],requestId:crypto.randomUUID()},c.env);if(!result)return c.json({error:'unavailable'},503);if(result.result_code==='not_found')return c.json({error:'not_found'},404);if(['already_closed','not_closed','another_active_ticket'].includes(String(result.result_code)))return c.json({error:result.result_code},409)
      if(action==='close'){const delivery=c.env.MAIN_WORKER.kickSupportDelivery().catch(()=>console.error('Admin support delivery deferred.'));try{c.executionCtx.waitUntil(delivery)}catch{/* test adapter */}}
      return c.json({status:result.result_code,ticketStatus:result.resulting_status})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/feature-controls/:featureId', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'system_controls_manage')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseFeatureControlChange(body)
    if (!parsed || parsed.featureId !== c.req.param('featureId')) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    try {
      const changed = await changeFeatureControl({
        ...parsed,
        actorSubject: actor.subject,
        actorEmail: actor.email,
        actorRole: actor.roles[0],
        requestId,
      }, c.env)
      if (changed.result_code === 'stale') {
        return c.json({ error: 'stale_feature_control_version', currentVersion: Number(changed.version) }, 409)
      }
      let propagation: 'refreshed' | 'pending' = 'refreshed'
      try { await c.env.MAIN_WORKER.refreshFeatureControls() } catch { propagation = 'pending' }
      console.info(JSON.stringify({
        event: 'feature_control_changed',
        feature_id: parsed.featureId,
        route_category: 'admin_system_controls',
        outcome: changed.result_code,
      }))
      return c.json({
        status: changed.result_code,
        featureId: changed.feature_id,
        enabled: changed.enabled,
        version: Number(changed.version),
        effectiveAt: changed.effective_at,
        disabledUntil: changed.disabled_until,
        propagation,
        warning: propagation === 'pending' ? 'saved_propagation_verification_pending' : null,
      })
    } catch {
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.get('/api/admin/csrf', (c) => {
    const existing = (c.req.header('cookie') ?? '').match(/(?:^|;\s*)admin_csrf=([^;]+)/)?.[1]
    const token = existing ?? crypto.randomUUID()
    if (!existing) c.header('Set-Cookie', 'admin_csrf=' + encodeURIComponent(token) + '; Path=/; Secure; SameSite=Strict')
    return c.json({ csrfToken: token })
  })
  app.post('/api/admin/actions/notifications/:notificationId/retry', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'notification_retry')) return c.json({ error: 'forbidden' }, 403)
    const originCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!originCheck.ok) return c.json({ error: originCheck.error }, 403)
    const notificationId = positiveId(c.req.param('notificationId'))
    if (!notificationId) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = validateActionRequest(body)
    if (!parsed.ok || validateReason(parsed.value.reason) === null) return c.json({ error: 'invalid_request' }, 400)
    const idempotencyKey = parsed.value.idempotencyKey as string
    const reason = validateReason(parsed.value.reason) as string
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'support' : actor.roles.join(',') || 'read_only'
    try {
      const result = await retryFailedNotification({ notificationId, actorSubject: actor.subject, actorEmail: actor.email, actorRole: actorCapability, requestId, idempotencyKey, reason }, c.env)
      if (result.result_code === 'not_found') {
        logAdminOperationalEvent({ event:'notification.retry', requestId, notificationId, outcome:'not_found', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error: 'not_found' }, 404)
      }
      if (result.result_code === 'not_retryable') {
        logAdminOperationalEvent({ event:'notification.retry', requestId, notificationId, outcome:'conflict', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error: 'conflict' }, 409)
      }
      logAdminOperationalEvent({ event:'notification.retry', requestId, notificationId, outcome:'success', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ status: result.result_code, notificationId, resultingStatus: result.resulting_status }, 200)
    } catch {
      logAdminOperationalEvent({ event:'notification.retry', requestId, notificationId, outcome:'unavailable', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/notifications/:notificationId/acknowledge', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'notification_acknowledge')) {
      const notificationId = positiveId(c.req.param('notificationId'))
      if (notificationId) {
        logAdminOperationalEvent({
          event:'notification.acknowledge', requestId:crypto.randomUUID(), notificationId,
          outcome:'forbidden', durationMs:0, actorCapability:actor.roles[0] === 'owner' ? 'support' : actor.roles.join(',') || 'read_only',
        })
      }
      return c.json({ error: 'forbidden' }, 403)
    }
    const originCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!originCheck.ok) return c.json({ error: originCheck.error }, 403)
    const notificationId = positiveId(c.req.param('notificationId'))
    if (!notificationId) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = validateActionRequest(body)
    const validatedReason = parsed.ok ? validateReason(parsed.value.reason) : null
    if (!parsed.ok || !validatedReason || validatedReason.length < 3) return c.json({ error: 'invalid_request' }, 400)
    const idempotencyKey = parsed.value.idempotencyKey as string
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'support' : actor.roles.join(',') || 'read_only'
    try {
      const result = await acknowledgeFailedNotification({
        notificationId,
        actorSubject: actor.subject,
        actorEmail: actor.email,
        actorRole: actorCapability,
        requestId,
        idempotencyKey,
        reason: validatedReason,
      }, c.env)
      if (result.result_code === 'not_found') {
        logAdminOperationalEvent({ event:'notification.acknowledge', requestId, notificationId, outcome:'not_found', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error: 'not_found' }, 404)
      }
      if (result.result_code === 'already_acknowledged') {
        logAdminOperationalEvent({ event:'notification.acknowledge', requestId, notificationId, outcome:'already_acknowledged', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error: 'conflict' }, 409)
      }
      if (result.result_code === 'not_acknowledgeable') {
        logAdminOperationalEvent({ event:'notification.acknowledge', requestId, notificationId, outcome:'wrong_state', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error: 'conflict' }, 409)
      }
      logAdminOperationalEvent({ event:'notification.acknowledge', requestId, notificationId, outcome:result.result_code === 'duplicate' ? 'duplicate' : 'success', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({
        status: result.result_code,
        notificationId,
        resultingStatus: result.resulting_status,
        acknowledgedAt: result.acknowledged_at,
      }, 200)
    } catch {
      logAdminOperationalEvent({ event:'notification.acknowledge', requestId, notificationId, outcome:'unavailable', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/start-processing', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_process')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    if (!withdrawalId || withdrawalId > 2147483647) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseStartProcessingBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await startWithdrawalProcessing({
        withdrawalId, actorSubject: actor.subject, actorEmail: actor.email,
        actorRole: actorCapability, requestId, ...parsed,
      }, c.env)
      const outcome = result.result_code === 'processing_started' ? 'success' : result.result_code
      logAdminOperationalEvent({ event: 'withdrawal.start_processing', requestId, withdrawalId, outcome, durationMs: Date.now() - startedAt, actorCapability })
      if (result.result_code === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.result_code === 'conflict') return c.json({ error: 'conflict' }, 409)
      if (result.result_code === 'processing_started') kickCustomerNotificationDelivery(c)
      return c.json({ status: result.result_code, withdrawalId, resultingStatus: result.resulting_status, processingAt: result.processing_at })
    } catch {
      logAdminOperationalEvent({ event: 'withdrawal.start_processing', requestId, withdrawalId, outcome: 'unavailable', durationMs: Date.now() - startedAt, actorCapability })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/reject', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_reject')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    if (!withdrawalId || withdrawalId > 2147483647) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseRejectWithdrawalBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await rejectWithdrawal({
        withdrawalId, actorSubject: actor.subject, actorEmail: actor.email,
        actorRole: actorCapability, requestId, ...parsed,
      }, c.env)
      const outcome = result.result_code === 'withdrawal_rejected' ? 'success' : result.result_code
      logAdminOperationalEvent({ event: 'withdrawal.reject', requestId, withdrawalId, outcome, durationMs: Date.now() - startedAt, actorCapability })
      if (result.result_code === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.result_code === 'conflict') return c.json({ error: 'conflict' }, 409)
      if (result.result_code === 'withdrawal_rejected') kickCustomerNotificationDelivery(c)
      return c.json({
        status: result.result_code,
        withdrawalId,
        resultingStatus: result.resulting_status,
        rejectedAt: result.rejected_at,
        releasedItemCount: result.released_item_count,
        releasedAmountUsd: result.released_amount_usd,
        notificationQueued: result.notification_queued,
      })
    } catch {
      logAdminOperationalEvent({ event: 'withdrawal.reject', requestId, withdrawalId, outcome: 'unavailable', durationMs: Date.now() - startedAt, actorCapability })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/reveal-destination', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    c.header('Pragma', 'no-cache')
    c.header('Expires', '0')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_destination_reveal')) {
      return c.json({ error: 'forbidden' }, 403)
    }
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647
      || !allocationId || allocationId > 2147483647) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseDestinationRevealBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await revealWithdrawalAllocationDestination({
        withdrawalId, allocationId, actorSubject: actor.subject,
        actorEmail: actor.email, actorRole: 'finance', requestId,
        reason: parsed.reason,
      }, c.env)
      const outcome = result.resultCode === 'revealed' ? 'success' : result.resultCode
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.destination_reveal', requestId,
        withdrawalId, allocationId, outcome,
        durationMs: Date.now() - startedAt, actorCapability,
      })
      if (result.resultCode === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.resultCode === 'conflict') return c.json({ error: 'conflict' }, 409)
      return c.json({
        status: 'revealed',
        allocationId,
        methodCode: result.methodCode,
        destination: result.destination,
      })
    } catch {
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.destination_reveal', requestId,
        withdrawalId, allocationId, outcome: 'unavailable',
        durationMs: Date.now() - startedAt, actorCapability,
      })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-usdt', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_pay')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647
      || !allocationId || allocationId > 2147483647) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseMarkUsdtAllocationPaidBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await markUsdtAllocationPaid({
        withdrawalId, allocationId, actorSubject: actor.subject,
        actorEmail: actor.email, actorRole: 'finance', requestId, ...parsed,
      }, c.env)
      const outcome = result.resultCode === 'paid_recorded' ? 'success' : result.resultCode
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.mark_paid_usdt', requestId,
        withdrawalId, allocationId, outcome,
        durationMs: Date.now() - startedAt, actorCapability,
      })
      if (result.resultCode === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.resultCode === 'conflict') return c.json({ error: 'conflict' }, 409)
      return c.json({
        status: result.resultCode,
        withdrawalId,
        allocationId,
        resultingState: result.resultingState,
        paidAt: result.paidAt,
        actualPayoutAmount: result.actualPayoutAmount,
        actualPayoutCurrency: result.actualPayoutCurrency,
        maskedExternalReference: result.maskedExternalReference,
      })
    } catch {
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.mark_paid_usdt', requestId,
        withdrawalId, allocationId, outcome: 'unavailable',
        durationMs: Date.now() - startedAt, actorCapability,
      })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-mobile', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_pay')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647
      || !allocationId || allocationId > 2147483647) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseMarkMobileAllocationPaidBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await markMobileAllocationPaid({
        withdrawalId, allocationId, actorSubject: actor.subject,
        actorEmail: actor.email, actorRole: 'finance', requestId, ...parsed,
      }, c.env)
      const outcome = result.resultCode === 'paid_recorded' ? 'success' : result.resultCode
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.mark_paid_mobile', requestId,
        withdrawalId, allocationId, outcome,
        durationMs: Date.now() - startedAt, actorCapability,
      })
      if (result.resultCode === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.resultCode === 'conflict') return c.json({ error: 'conflict' }, 409)
      return c.json({
        status: result.resultCode,
        withdrawalId,
        allocationId,
        resultingState: result.resultingState,
        paidAt: result.paidAt,
        actualPayoutAmount: result.actualPayoutAmount,
        actualPayoutCurrency: result.actualPayoutCurrency,
        exchangeRate: result.exchangeRate,
        exchangeRateSource: result.exchangeRateSource,
        exchangeRateQuotedAt: result.exchangeRateQuotedAt,
        maskedExternalReference: result.maskedExternalReference,
      })
    } catch {
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.mark_paid_mobile', requestId,
        withdrawalId, allocationId, outcome: 'unavailable',
        durationMs: Date.now() - startedAt, actorCapability,
      })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-manual', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_pay')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647 || !allocationId || allocationId > 2147483647) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseMarkManualAllocationPaidBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await markManualAllocationPaid({ withdrawalId, allocationId,
        actorSubject: actor.subject, actorEmail: actor.email, actorRole: 'finance', requestId, ...parsed }, c.env)
      logAdminOperationalEvent({ event: 'withdrawal.allocation.mark_paid_manual', requestId,
        withdrawalId, allocationId, outcome: result.resultCode === 'paid_recorded' ? 'success' : result.resultCode,
        durationMs: Date.now() - startedAt, actorCapability })
      if (result.resultCode === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.resultCode === 'conflict') return c.json({ error: 'conflict' }, 409)
      return c.json({ status: result.resultCode, withdrawalId, allocationId,
        resultingState: result.resultingState, paidAt: result.paidAt,
        actualPayoutAmount: result.actualPayoutAmount, actualPayoutCurrency: result.actualPayoutCurrency,
        exchangeRate: result.exchangeRate, exchangeRateSource: result.exchangeRateSource,
        exchangeRateQuotedAt: result.exchangeRateQuotedAt, maskedExternalReference: result.maskedExternalReference })
    } catch {
      logAdminOperationalEvent({ event: 'withdrawal.allocation.mark_paid_manual', requestId,
        withdrawalId, allocationId, outcome: 'unavailable', durationMs: Date.now() - startedAt, actorCapability })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-failed', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_fail')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647
      || !allocationId || allocationId > 2147483647) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseMarkAllocationFailedBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await markAllocationFailed({
        withdrawalId, allocationId, actorSubject: actor.subject,
        actorEmail: actor.email, actorRole: 'finance', requestId, ...parsed,
      }, c.env)
      const outcome = result.resultCode === 'failed_recorded' ? 'success' : result.resultCode
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.mark_failed', requestId,
        withdrawalId, allocationId, outcome,
        durationMs: Date.now() - startedAt, actorCapability,
      })
      if (result.resultCode === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.resultCode === 'conflict') return c.json({ error: 'conflict' }, 409)
      return c.json({
        status: result.resultCode,
        withdrawalId,
        allocationId,
        resultingState: result.resultingState,
        failedAt: result.failedAt,
        failureCategory: result.failureCategory,
      })
    } catch {
      logAdminOperationalEvent({
        event: 'withdrawal.allocation.mark_failed', requestId,
        withdrawalId, allocationId, outcome: 'unavailable',
        durationMs: Date.now() - startedAt, actorCapability,
      })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/retry', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_fail')) return c.json({ error: 'forbidden' }, 403)
    const httpCheck = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!httpCheck.ok) return c.json({ error: httpCheck.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647 || !allocationId || allocationId > 2147483647) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseRetryFailedAllocationBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await retryFailedAllocation({
        withdrawalId, allocationId, actorSubject: actor.subject, actorEmail: actor.email,
        actorRole: 'finance', requestId, ...parsed,
      }, c.env)
      const outcome = result.resultCode === 'retry_recorded' ? 'success' : result.resultCode
      logAdminOperationalEvent({ event: 'withdrawal.allocation.retry_failed', requestId, withdrawalId, allocationId, outcome, durationMs: Date.now() - startedAt, actorCapability })
      if (result.resultCode === 'not_found') return c.json({ error: 'not_found' }, 404)
      if (result.resultCode === 'conflict') return c.json({ error: 'conflict' }, 409)
      return c.json({ status: result.resultCode, withdrawalId, allocationId, resultingState: result.resultingState, processingAt: result.processingAt, retryCount: result.retryCount })
    } catch {
      logAdminOperationalEvent({ event: 'withdrawal.allocation.retry_failed', requestId, withdrawalId, allocationId, outcome: 'unavailable', durationMs: Date.now() - startedAt, actorCapability })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/request-replacement', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_pay')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId')); const allocationId = positiveId(c.req.param('allocationId'))
    if (!withdrawalId || withdrawalId > 2147483647 || !allocationId || allocationId > 2147483647) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown; try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseReplacementRequestBody(body); if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID(); const startedAt = Date.now(); const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await requestAllocationReplacement({ withdrawalId, allocationId, actorSubject: actor.subject, actorEmail: actor.email, requestId, ...parsed }, c.env)
      const outcome = result.resultCode === 'replacement_requested' ? 'success' : result.resultCode === 'duplicate' ? 'duplicate' : result.resultCode === 'not_found' ? 'not_found' : 'conflict'
      logAdminOperationalEvent({ event:'withdrawal.allocation.replacement_requested', requestId, withdrawalId, allocationId, outcome, durationMs:Date.now()-startedAt, actorCapability })
      if (result.resultCode === 'not_found') return c.json({ error:'not_found' },404)
      if (result.resultCode === 'conflict') return c.json({ error:'conflict' },409)
      if (result.resultCode === 'replacement_requested') kickCustomerNotificationDelivery(c)
      return c.json({ status: result.resultCode, withdrawalId, allocationId, replacementRequestId: result.requestId, amountUsd: result.amountUsd, expiresAt: result.expiresAt })
    } catch { logAdminOperationalEvent({ event:'withdrawal.allocation.replacement_requested', requestId, withdrawalId, allocationId, outcome:'unavailable', durationMs:Date.now()-startedAt, actorCapability }); return c.json({ error:'unavailable' },503) }
  })
  app.post('/api/admin/actions/withdrawals/:withdrawalId/finalize-paid', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_pay')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const withdrawalId = positiveId(c.req.param('withdrawalId'))
    if (!withdrawalId || withdrawalId > 2147483647) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown; try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseFinalizeWithdrawalBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID(); const startedAt = Date.now(); const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    try {
      const result = await finalizeWithdrawalPaid({ withdrawalId, actorSubject: actor.subject, actorEmail: actor.email, actorRole:'finance', requestId, ...parsed }, c.env)
      const outcome = result.resultCode === 'finalized' ? 'success' : result.resultCode === 'duplicate' ? 'duplicate' : result.resultCode === 'not_found' ? 'not_found' : 'conflict'
      logAdminOperationalEvent({ event:'withdrawal.finalize_paid', requestId, withdrawalId, outcome, durationMs:Date.now()-startedAt, actorCapability })
      if (result.resultCode === 'not_found') return c.json({ error:'not_found' },404)
      if (result.resultCode === 'conflict') return c.json({ error:'conflict' },409)
      if (result.resultCode === 'finalized') kickCustomerNotificationDelivery(c)
      return c.json({ status: result.resultCode, withdrawalId, resultingStatus: result.resultingStatus, paidAt: result.paidAt, effectiveAllocationCount: result.effectiveAllocationCount, paidTotalUsd: result.paidTotalUsd, cashbackItemCount: result.cashbackItemCount })
    } catch {
      logAdminOperationalEvent({ event:'withdrawal.finalize_paid', requestId, withdrawalId, outcome:'unavailable', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error:'unavailable' },503)
    }
  })
  app.post('/api/admin/actions/orders/:orderId/resync', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    const orderId = parseAliExpressOrderId(c.req.param('orderId'))
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    if (!hasCapability(actor, 'order_resync')) {
      logAdminOperationalEvent({ event:'order.resync', requestId, orderId:orderId ?? undefined, outcome:'forbidden', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error: 'forbidden' }, 403)
    }
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    if (!orderId) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    const parsed = parseOrderResyncBody(body)
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    if (!await adminProviderFeatureEnabled(c.env, 'SINGLE_ORDER_RECHECK')) {
      logAdminOperationalEvent({ event:'order.resync', requestId, orderId, outcome:'disabled', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error:'feature_temporarily_unavailable' },503)
    }
    try {
      const result = await resyncKnownOrder({
        orderId, actorSubject: actor.subject, actorEmail: actor.email,
        requestId, body: parsed,
      }, c.env)
      const outcome = result.resultCode === 'UPDATED' ? 'success'
        : result.resultCode === 'NO_CHANGE' ? 'no_change'
          : result.resultCode === 'NEEDS_FINANCIAL_RECONCILIATION' ? 'needs_review'
            : result.resultCode === 'STALE_PROVIDER_RESPONSE' ? 'stale'
              : result.resultCode === 'RATE_LIMITED' ? 'rate_limited'
                : result.resultCode === 'MALFORMED_PROVIDER_RESPONSE' ? 'malformed'
                  : result.resultCode === 'PROVIDER_UNAVAILABLE' ? 'unavailable'
                    : result.resultCode === 'COOLDOWN' ? 'cooldown'
                      : result.resultCode === 'NOT_FOUND' ? 'not_found' : 'conflict'
      logAdminOperationalEvent({ event:'order.resync', requestId, orderId, outcome, durationMs:Date.now()-startedAt, actorCapability })
      const response = {
        status: result.resultCode, orderId, replayed: result.replayed,
        cooldownUntil: result.cooldownUntil,
        claimBefore: result.claimBefore ?? null, claimAfter: result.claimAfter ?? null,
        changedOrderCount: result.changedOrderCount ?? 0,
        itemsCreated: result.itemsCreated ?? 0, itemsSettled: result.itemsSettled ?? 0,
        itemsCancelled: result.itemsCancelled ?? 0, itemsReversed: result.itemsReversed ?? 0,
        settlementIssues: result.settlementIssues ?? 0,
        warnings: result.warnings ?? [], changedFields: result.changedFields ?? [],
      }
      if (result.resultCode === 'IN_PROGRESS') return c.json({ ...response, error:'conflict' }, 409)
      if (result.resultCode === 'COOLDOWN') return c.json({ ...response, error:'cooldown' }, 429)
      if (result.resultCode === 'RATE_LIMITED') return c.json({ ...response, error:'rate_limited' }, 429)
      if (result.resultCode === 'PROVIDER_UNAVAILABLE') return c.json({ ...response, error:'provider_unavailable' }, 503)
      if (result.resultCode === 'MALFORMED_PROVIDER_RESPONSE') return c.json({ ...response, error:'malformed_provider_response' }, 502)
      if (result.resultCode === 'IDENTITY_CONFLICT') return c.json({ ...response, error:'identity_conflict' }, 409)
      return c.json(response)
    } catch {
      logAdminOperationalEvent({ event:'order.resync', requestId, orderId, outcome:'unavailable', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error:'unavailable' }, 503)
    }
  })
  app.post('/api/admin/actions/provider/sync', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
    if (!hasCapability(actor, 'provider_sync')) {
      logAdminOperationalEvent({ event:'provider.sync', requestId, outcome:'forbidden', durationMs:0, actorCapability })
      return c.json({ error:'forbidden' },403)
    }
    const http = validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error:http.error },403)
    let body: unknown
    try { body=await c.req.json() } catch { return c.json({ error:'invalid_request' },400) }
    const parsed=parseManualProviderSyncBody(body)
    if (!parsed) return c.json({ error:'invalid_request' },400)
    if (!await adminProviderFeatureEnabled(c.env, 'MANUAL_FULL_SYNC')) {
      logAdminOperationalEvent({ event:'provider.sync', requestId, outcome:'disabled', durationMs:Date.now()-startedAt, actorCapability })
      return c.json({ error:'feature_temporarily_unavailable' },503)
    }
    const audit = { event:'provider.sync' as const, requestId, actorCapability, actorSubject:actor.subject, reason:parsed.reason }
    logAdminOperationalEvent({ ...audit, outcome:'started', durationMs:0 })
    try {
      const result=await c.env.MAIN_WORKER.syncNow()
      if (result.status==='disabled') return c.json({ error:'feature_temporarily_unavailable' },503)
      if (result.status==='already_running') {
        logAdminOperationalEvent({ ...audit, outcome:'conflict', durationMs:Date.now()-startedAt })
        return c.json({ error:'already_running', status:result.status },409)
      }
      const counts=result.summaries.reduce((total,summary)=>({
        ordersFetched:total.ordersFetched+summary.ordersFetched,
        ordersUpserted:total.ordersUpserted+summary.ordersUpserted,
        cashbackCreated:total.cashbackCreated+summary.cashbackItemsCreated,
        cashbackSettled:total.cashbackSettled+summary.cashbackItemsSettledWaitingWithdrawal,
        cashbackCancelled:total.cashbackCancelled+summary.cashbackItemsCancelled,
        cashbackReversed:total.cashbackReversed+summary.cashbackItemsReversed,
      }),{ordersFetched:0,ordersUpserted:0,cashbackCreated:0,cashbackSettled:0,cashbackCancelled:0,cashbackReversed:0})
      if (result.status==='failed') {
        logAdminOperationalEvent({ ...audit, outcome:'failed', durationMs:Date.now()-startedAt, counts })
        return c.json({ error:'unavailable', status:result.status, counts },503)
      }
      logAdminOperationalEvent({ ...audit, outcome:'completed', durationMs:Date.now()-startedAt, counts })
      return c.json({ status:result.status, counts })
    } catch {
      logAdminOperationalEvent({ ...audit, outcome:'failed', durationMs:Date.now()-startedAt })
      return c.json({ error:'unavailable' },503)
    }
  })
  for (const action of ['acknowledge','resolve-external','false-positive'] as const) {
    app.post(`/api/admin/actions/financial-reconciliation/:conflictId/${action}`, async (c) => {
      c.header('Cache-Control', 'no-store, private')
      const actor = c.get('actionActor')
      const conflictId = positiveId(c.req.param('conflictId'))
      const requestId = crypto.randomUUID()
      const startedAt = Date.now()
      const actorCapability = actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only'
      if (!hasCapability(actor, 'financial_reconciliation_review')) {
        logAdminOperationalEvent({ event:'financial_reconciliation.review', requestId, conflictId:conflictId ?? undefined, outcome:'forbidden', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error:'forbidden' },403)
      }
      const http = validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
      if (!http.ok) return c.json({ error:http.error },403)
      if (!conflictId) return c.json({ error:'invalid_request' },400)
      let body: unknown
      try { body=await c.req.json() } catch { return c.json({ error:'invalid_request' },400) }
      const parsed=parseFinancialReconciliationReviewBody(body)
      if (!parsed) return c.json({ error:'invalid_request' },400)
      try {
        const result=await reviewFinancialReconciliationConflict({
          conflictId,action:action==='acknowledge'?'acknowledge':action==='resolve-external'?'external_verified':'false_positive',
          actorSubject:actor.subject,actorEmail:actor.email,actorRole:actor.roles.includes('owner')?'owner':'finance',requestId,...parsed,
        },c.env)
        const outcome=result.resultCode === 'duplicate' ? 'duplicate'
          : ['acknowledge','external_verified','false_positive'].includes(result.resultCode) ? 'success'
            : result.resultCode === 'not_found' ? 'not_found' : 'conflict'
        logAdminOperationalEvent({ event:'financial_reconciliation.review', requestId, conflictId, outcome, durationMs:Date.now()-startedAt, actorCapability })
        if (result.resultCode === 'not_found') return c.json({ error:'not_found' },404)
        if (['conflict','already_acknowledged','already_resolved'].includes(result.resultCode)) return c.json({ error:'conflict',status:result.resultCode },409)
        return c.json({status:result.resultCode,conflictId,resultingStatus:result.resultingStatus,resolutionKind:result.resolutionKind,reviewedAt:result.reviewedAt})
      } catch {
        logAdminOperationalEvent({ event:'financial_reconciliation.review', requestId, conflictId, outcome:'unavailable', durationMs:Date.now()-startedAt, actorCapability })
        return c.json({ error:'unavailable' },503)
      }
    })
  }
  app.get('/api/admin/withdrawal-methods', async (c) => {
    try {
      const actor = c.get('actionActor')
      return c.json({ ...(await listWithdrawalPaymentMethods(c.env)), canManage: hasCapability(actor, 'withdrawal_method_manage') })
    } catch { return c.json({ error: 'unavailable' }, 503) }
  })
  app.post('/api/admin/actions/withdrawal-methods/:methodId/presentation', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'withdrawal_method_manage')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const methodId = positiveId(c.req.param('methodId'))
    if (!methodId) return c.json({ error: 'invalid_request' }, 400)
    let body: unknown
    try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_request' }, 400)
    const input = body as Record<string, unknown>
    if (Object.keys(input).some(key => !['presentation', 'idempotencyKey', 'reason'].includes(key))) return c.json({ error: 'invalid_request' }, 400)
    const parsed = parseMethodToggleBody({ idempotencyKey: input.idempotencyKey, reason: input.reason })
    if (!parsed) return c.json({ error: 'invalid_request' }, 400)
    try {
      const methods = (await listWithdrawalPaymentMethods(c.env)).methods
      const method = methods.find(row => row.id === methodId)
      if (!method) return c.json({ error: 'not_found' }, 404)
      if (!['usdt_wallet', 'mobile_topup', 'manual_payout'].includes(method.destinationType)) return c.json({ error: 'NO_PAYOUT_PROCESSOR_CONFIGURED' }, 409)
      const presentation = parseMethodPresentation(input.presentation, method.destinationType)
      if (!presentation) return c.json({ error: 'INVALID_METHOD_PRESENTATION', detail: method.destinationType === 'manual_payout'
        ? 'Provide AR/EN/FR copy and between one and eight unique, valid customer fields.'
        : 'Localized copy and both canonical required processor fields are required.' }, 422)
      const result = await configureWithdrawalMethodPresentation(methodId, presentation, {
        ...parsed, actorSubject: actor.subject, actorEmail: actor.email,
        actorRole: actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only', requestId: crypto.randomUUID(),
      }, c.env)
      if (result.result_code === 'invalid_configuration') return c.json({ error: 'INVALID_METHOD_PRESENTATION' }, 422)
      if (result.result_code === 'not_found') return c.json({ error: 'not_found' }, 404)
      return c.json({ status: result.result_code, methodId })
    } catch { return c.json({ error: 'unavailable' }, 503) }
  })
  for (const operation of ['create', 'update'] as const) {
    const path = operation === 'create'
      ? '/api/admin/actions/withdrawal-methods/create'
      : '/api/admin/actions/withdrawal-methods/:methodId/update'
    app.post(path, async (c) => {
      const actor = c.get('actionActor')
      if (!hasCapability(actor, 'withdrawal_method_manage')) return c.json({ error: 'forbidden' }, 403)
      const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
      if (!http.ok) return c.json({ error: http.error }, 403)
      const methodId = operation === 'update' ? positiveId(c.req.param('methodId')) : null
      if (operation === 'update' && !methodId) return c.json({ error: 'invalid_request' }, 400)
      let body: unknown
      try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const candidate = body as Record<string, unknown>
        if (candidate.destinationType === 'manual_payout' && !['USD', 'DZD'].includes(String(candidate.payoutCurrency))) {
          return c.json({ error: 'UNSUPPORTED_MANUAL_PAYOUT_CURRENCY', detail: 'Manual payouts support USD or DZD only.' }, 422)
        }
      }
      const parsed = parseMethodConfigurationBody(body)
      if (!parsed) return c.json({ error: 'invalid_request' }, 400)
      try {
        if (operation === 'update') {
          const existing = (await listWithdrawalPaymentMethods(c.env)).methods.find(row => row.id === methodId)
          if (!existing) return c.json({ error: 'not_found' }, 404)
          if (existing.destinationType !== parsed.config.destinationType) return c.json({ error: 'PROCESSOR_CONTRACT_IMMUTABLE' }, 409)
        }
        const result = await configureWithdrawalMethod(operation, methodId, {
          ...parsed, config: parsed.config, actorSubject: actor.subject, actorEmail: actor.email,
          actorRole: actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only', requestId: crypto.randomUUID(),
        }, c.env)
        if (result.result_code === 'not_found') return c.json({ error: 'not_found' }, 404)
        if (result.result_code === 'conflict') return c.json({ error: 'conflict' }, 409)
        return c.json({ status: result.result_code, methodId: result.method_id, enabled: result.enabled })
      } catch { return c.json({ error: 'unavailable' }, 503) }
    })
  }
  for (const enabled of [true, false] as const) {
    app.post(`/api/admin/actions/withdrawal-methods/:methodId/${enabled ? 'enable' : 'disable'}`, async (c) => {
      const actor = c.get('actionActor')
      if (!hasCapability(actor, 'withdrawal_method_manage')) return c.json({ error: 'forbidden' }, 403)
      const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
      if (!http.ok) return c.json({ error: http.error }, 403)
      const methodId = positiveId(c.req.param('methodId'))
      if (!methodId) return c.json({ error: 'invalid_request' }, 400)
      let body: unknown
      try { body = await c.req.json() } catch { return c.json({ error: 'invalid_request' }, 400) }
      const parsed = parseMethodToggleBody(body)
      if (!parsed) return c.json({ error: 'invalid_request' }, 400)
      try {
        const method = (await listWithdrawalPaymentMethods(c.env)).methods.find(row => row.id === methodId)
        if (!method) return c.json({ error: 'not_found' }, 404)
        if (enabled) {
          if (!['usdt_wallet', 'mobile_topup', 'manual_payout'].includes(method.destinationType)) return c.json({ error: 'NO_PAYOUT_PROCESSOR_CONFIGURED' }, 409)
          if (method.destinationType === 'manual_payout' && !['USD', 'DZD'].includes(method.payoutCurrency)) return c.json({ error: 'UNSUPPORTED_MANUAL_PAYOUT_CURRENCY' }, 422)
          if (!parseMethodPresentation(method.customerPresentation, method.destinationType)) return c.json({ error: 'INVALID_METHOD_PRESENTATION', detail: method.destinationType === 'manual_payout'
            ? 'Configure AR/EN/FR copy and at least one valid customer destination field before enabling.'
            : 'Configure localized copy and both required processor fields before enabling.' }, 422)
        }
        const result = await setWithdrawalMethodEnabled(methodId, enabled, {
          ...parsed, actorSubject: actor.subject, actorEmail: actor.email,
          actorRole: actor.roles[0] === 'owner' ? 'finance' : actor.roles.join(',') || 'read_only', requestId: crypto.randomUUID(),
        }, c.env, method.destinationType)
        if (result.result_code === 'not_found') return c.json({ error: 'not_found' }, 404)
        if (result.result_code === 'conflict') return c.json({ error: 'conflict' }, 409)
        return c.json({ status: result.result_code, methodId: result.method_id, enabled: result.enabled })
      } catch { return c.json({ error: 'unavailable' }, 503) }
    })
  }
  app.get('/api/admin/dashboard', async (c) => {
    try { return c.json(await getDashboardMetrics(c.env)) }
    catch { console.error('Admin dashboard read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/dashboard/executive', async (c) => {
    c.header('Cache-Control', 'no-store, private')
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'business_analytics_view')) return c.json({ error: 'forbidden' }, 403)
    const input = parseExecutiveDashboardRequest(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_query' }, 400)
    try {
      return c.json(await getExecutiveDashboardData(input, actor, c.env))
    } catch (error) {
      if (error instanceof ExecutiveDashboardUnavailableError) {
        return c.json({ error: 'executive_dashboard_unavailable' }, 503)
      }
      return c.json({ error: 'executive_dashboard_unavailable' }, 503)
    }
  })
  app.get('/api/admin/orders', async (c) => {
    const input = parsePageInput(new URL(c.req.url), {
      allowSearch: true,
      allowUser: true,
      statuses: ADMIN_ORDER_STATUSES,
      allowOrderFilters: true,
    })
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listOrders(input, c.env)) }
    catch { console.error('Admin orders read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/orders/:orderId', async (c) => {
    const orderId = parseAliExpressOrderId(c.req.param('orderId'))
    if (!orderId) return c.json({ error: 'invalid_request' }, 400)
    try {
      const detail = await getOrderDetail(orderId, c.env)
      if (!detail) return c.json({ error: 'not_found' }, 404)
      const actor = c.get('actionActor')
      const canReviewFinancialReconciliation=hasCapability(actor,'financial_reconciliation_review')
      const financialReconciliationConflicts=canReviewFinancialReconciliation
        ? await listActiveFinancialReconciliationConflictsForOrder(orderId,c.env) : []
      return c.json({ ...detail, canResync: hasCapability(actor, 'order_resync'), canDelete: hasCapability(actor, 'order_delete') && actor.roles.includes('owner'), financialReconciliationConflicts })
    }
    catch { console.error('Admin order detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.post('/api/admin/actions/orders/:orderId/delete', async (c) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'order_delete') || !actor.roles.includes('owner')) return c.json({ error: 'forbidden' }, 403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({ error: http.error }, 403)
    const orderId = parseAliExpressOrderId(c.req.param('orderId'))
    if (!orderId) return c.json({ error: 'invalid_request' }, 400)
    const bounded = await readBoundedBody(c.req.raw, 2048).catch(() => null)
    if (!bounded) return c.json({ error: 'invalid_request' }, 400)
    if (!bounded.ok) return c.json({ error: 'payload_too_large' }, 413)
    const input = parseOrderDelete(parseJsonObject(bounded.bytes))
    if (!input) return c.json({ error: 'invalid_order_deletion' }, 422)
    try {
      const result = await deleteUnprocessedOrder(orderId, input,
        { subject: actor.subject, email: actor.email, role: 'owner', requestId: crypto.randomUUID() }, c.env)
      if (result === 'not_found') return c.json({ error: result }, 404)
      if (result !== 'deleted') return c.json({ error: result }, 409)
      return c.json({ status: 'deleted', financialHistoryPreserved: true })
    } catch { console.error('Order deletion failed.', { error_category: 'order_deletion_unavailable' }); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/withdrawals', async (c) => {
    const input = parsePageInput(new URL(c.req.url), {
      allowUser: true,
      statuses: ADMIN_WITHDRAWAL_STATUSES,
    })
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listWithdrawals(input, c.env)) }
    catch { console.error('Admin withdrawals read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/withdrawals/:id', async (c) => {
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    try {
      const detail = await getWithdrawalDetail(id, c.env)
      if (!detail) return c.json({ error: 'not_found' }, 404)
      const actor = c.get('actionActor')
      return c.json({
        ...detail,
        canStartProcessing: hasCapability(actor, 'withdrawal_process'),
        canReject: hasCapability(actor, 'withdrawal_reject'),
        canRevealDestination: hasCapability(actor, 'withdrawal_destination_reveal'),
        canMarkPaidUsdt: hasCapability(actor, 'withdrawal_pay'),
        canMarkPaidMobile: hasCapability(actor, 'withdrawal_pay'),
        canMarkFailed: hasCapability(actor, 'withdrawal_fail'),
        canFinalize: hasCapability(actor, 'withdrawal_pay'),
      })
    }
    catch { console.error('Admin withdrawal detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/funding', async (c) => {
    const url = new URL(c.req.url)
    const input = parsePageInput(url, { statuses: ['draft','confirmed','cancelled'] })
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    const dateParam=(key:string)=>{
      const value=url.searchParams.get(key)
      if(value===null||value==='')return undefined
      const parsed=new Date(`${value}T00:00:00Z`)
      if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)return null
      return value
    }
    const currencyRaw=url.searchParams.get('currency')
    const currency=currencyRaw===null||currencyRaw===''?undefined:currencyRaw.trim().toUpperCase()
    const staleRaw=url.searchParams.get('stale')
    const readinessRaw=url.searchParams.get('readiness')
    const createdFrom=dateParam('createdFrom'),createdTo=dateParam('createdTo'),confirmedFrom=dateParam('confirmedFrom'),confirmedTo=dateParam('confirmedTo')
    if((currency!==undefined&&!/^[A-Z]{3,12}$/.test(currency))||[createdFrom,createdTo,confirmedFrom,confirmedTo].includes(null)
      ||(staleRaw!==null&&staleRaw!==''&&staleRaw!=='true'&&staleRaw!=='false')
      ||(readinessRaw!==null&&readinessRaw!==''&&!['ready','blocked','stale'].includes(readinessRaw)))return c.json({error:'invalid_request'},400)
    const fundingInput={...input,currency,createdFrom:createdFrom??undefined,createdTo:createdTo??undefined,
      confirmedFrom:confirmedFrom??undefined,confirmedTo:confirmedTo??undefined,
      stale:staleRaw===null||staleRaw===''?undefined:staleRaw==='true',
      readiness:readinessRaw==null||readinessRaw===''?undefined:readinessRaw as 'ready'|'blocked'|'stale'}
    try { const actor=c.get('actionActor'); return c.json({...await listFunding(fundingInput, c.env),canCreate:hasCapability(actor,'funding_create')}) }
    catch { console.error('Admin funding read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/funding/:id', async (c) => {
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    try { const detail = await getFundingDetail(id, c.env); if(!detail)return c.json({ error: 'not_found' },404); const actor=c.get('actionActor'); return c.json({...detail,canConfirm:hasCapability(actor,'funding_confirm'),canCancel:hasCapability(actor,'funding_cancel')}) }
    catch { console.error('Admin funding detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/funding-eligible', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'funding_create')) return c.json({error:'forbidden'},403)
    const currency=c.req.query('currency')?.trim().toUpperCase()
    if(!currency || !/^[A-Z]{3,12}$/.test(currency)) return c.json({error:'invalid_request'},400)
    try{return c.json({items:await listFundingCandidates(currency,c.env)})}catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/funding/drafts', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'funding_create')) return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if(!http.ok) return c.json({error:http.error},403)
    let body:unknown
    try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseCreateFundingDraftBody(body)
    if(!parsed) return c.json({error:'invalid_request'},400)
    const requestId=crypto.randomUUID(),startedAt=Date.now(),actorCapability=actor.roles[0]==='owner'?'finance':actor.roles.join(',')||'read_only'
    try{
      const result=await createFundingDraft({...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId},c.env)
      logAdminOperationalEvent({event:'funding.create',requestId,batchId:result.batchId??undefined,outcome:result.resultCode==='created'?'created':result.resultCode==='duplicate'?'duplicate':'conflict',durationMs:Date.now()-startedAt,actorCapability})
      if(result.resultCode==='conflict') return c.json({error:'conflict'},409)
      return c.json({status:result.resultCode,batchId:result.batchId,currency:result.currency,itemCount:result.itemCount,total:result.total},result.resultCode==='created'?201:200)
    }catch{
      logAdminOperationalEvent({event:'funding.create',requestId,outcome:'unavailable',durationMs:Date.now()-startedAt,actorCapability})
      return c.json({error:'unavailable'},503)
    }
  })
  app.post('/api/admin/actions/funding/:id/confirm', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'funding_confirm')) return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if(!http.ok) return c.json({error:http.error},403)
    const batchId=positiveId(c.req.param('id'))
    if(!batchId) return c.json({error:'invalid_request'},400)
    let body:unknown
    try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseConfirmFundingBody(body)
    if(!parsed) return c.json({error:'invalid_request'},400)
    const requestId=crypto.randomUUID(),startedAt=Date.now(),actorCapability=actor.roles[0]==='owner'?'finance':actor.roles.join(',')||'read_only'
    try{
      const result=await confirmFundingReceived({batchId,...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId},c.env)
      logAdminOperationalEvent({event:'funding.confirm',requestId,batchId,outcome:result.resultCode==='confirmed'?'confirmed':result.resultCode==='duplicate'?'duplicate':result.resultCode==='not_found'?'not_found':'conflict',durationMs:Date.now()-startedAt,actorCapability})
      if(result.resultCode==='not_found') return c.json({error:'not_found'},404)
      if(result.resultCode==='conflict') return c.json({error:'conflict'},409)
      if(result.resultCode==='confirmed') kickCustomerNotificationDelivery(c)
      return c.json({status:result.resultCode,batchId,statusAfter:result.status,currency:result.currency,total:result.fundedTotal,itemCount:result.itemCount,confirmedAt:result.confirmedAt})
    }catch{
      logAdminOperationalEvent({event:'funding.confirm',requestId,batchId,outcome:'unavailable',durationMs:Date.now()-startedAt,actorCapability})
      return c.json({error:'unavailable'},503)
    }
  })
  app.post('/api/admin/actions/funding/:id/cancel', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'funding_cancel')) return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if(!http.ok) return c.json({error:http.error},403)
    const batchId=positiveId(c.req.param('id'))
    if(!batchId) return c.json({error:'invalid_request'},400)
    let body:unknown
    try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseCancelFundingBody(body)
    if(!parsed) return c.json({error:'invalid_request'},400)
    const requestId=crypto.randomUUID(),startedAt=Date.now(),actorCapability=actor.roles[0]==='owner'?'finance':actor.roles.join(',')||'read_only'
    try{
      const result=await cancelFundingDraft({batchId,...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId},c.env)
      logAdminOperationalEvent({event:'funding.cancel',requestId,batchId,outcome:result.resultCode==='cancelled'?'cancelled':result.resultCode==='duplicate'?'duplicate':result.resultCode==='not_found'?'not_found':'conflict',durationMs:Date.now()-startedAt,actorCapability})
      if(result.resultCode==='not_found') return c.json({error:'not_found'},404)
      if(result.resultCode==='conflict') return c.json({error:'conflict'},409)
      return c.json({status:result.resultCode,batchId,resultingStatus:result.status,cancelledAt:result.cancelledAt})
    }catch{
      logAdminOperationalEvent({event:'funding.cancel',requestId,batchId,outcome:'unavailable',durationMs:Date.now()-startedAt,actorCapability})
      return c.json({error:'unavailable'},503)
    }
  })
  app.get('/api/admin/users', async (c) => {
    const actor=c.get('actionActor')
    if(!isKnownAdminReader(actor)) return c.json({error:'forbidden'},403)
    const input = parsePageInput(new URL(c.req.url), { allowSearch: true })
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await listUsers(input, c.env, hasCapability(actor, 'customer_pii_view'))) }
    catch { console.error('Admin users read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/users/telegram-metrics', async (c) => {
    if (!isKnownAdminReader(c.get('actionActor'))) return c.json({error:'forbidden'},403)
    try { return c.json(await getTelegramCustomerMetrics(c.env)) }
    catch { return c.json({error:'unavailable'},503) }
  })
  app.get('/api/admin/users/:id', async (c) => {
    const actor=c.get('actionActor')
    if(!isKnownAdminReader(actor)) return c.json({error:'forbidden'},403)
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    try { const detail = await getUserDetail(id, c.env, hasCapability(actor, 'customer_pii_view')); return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404) }
    catch { console.error('Admin user detail read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  const changeUserAccess = async (c: Context<{ Bindings: AdminBindings; Variables: AdminVariables }>, action: CustomerAccessAction) => {
    const actor = c.get('actionActor')
    if (!hasCapability(actor, 'customer_delete') || !actor.roles.includes('owner')) return c.json({error:'forbidden'},403)
    const http = validateActionHttpRequest(c.req.raw, new URL(c.req.url).origin)
    if (!http.ok) return c.json({error:http.error},403)
    const id = positiveId(c.req.param('id') ?? '')
    if (!id) return c.json({error:'invalid_request'},400)
    const bounded = await readBoundedBody(c.req.raw, 2048).catch(() => null)
    if (!bounded) return c.json({error:'invalid_request'},400)
    if (!bounded.ok) return c.json({error:'payload_too_large'},413)
    const parsed = parseCustomerAccess(action,parseJsonObject(bounded.bytes))
    if (!parsed) return c.json({error:'invalid_customer_access_action'},422)
    try {
      const result = await changeCustomerAccess(action,id, parsed,
        {subject:actor.subject,email:actor.email,role:'owner',requestId:crypto.randomUUID()},c.env)
      if (result==='not_found') return c.json({error:result},404)
      const expected = action==='unblock'?'active':action==='block'?'blocked':'deleted'
      if (result!==expected) return c.json({error:result},409)
      return c.json({status:result,financialHistoryPreserved:true})
    } catch { console.error('Customer access action failed.', {error_category:'customer_access_unavailable'}); return c.json({error:'unavailable'},503) }
  }
  app.post('/api/admin/actions/users/:id/block', c => changeUserAccess(c,'block'))
  app.post('/api/admin/actions/users/:id/unblock', c => changeUserAccess(c,'unblock'))
  app.post('/api/admin/actions/users/:id/delete', c => changeUserAccess(c,'delete'))
  app.get('/api/admin/users/:id/:section', async (c) => {
    const actor=c.get('actionActor')
    if(!isKnownAdminReader(actor)) return c.json({error:'forbidden'},403)
    const id=positiveId(c.req.param('id'))
    const section=c.req.param('section')
    if(!id) return c.json({error:'invalid_request'},400)
    if(!CUSTOMER_SUPPORT_SECTIONS.includes(section as typeof CUSTOMER_SUPPORT_SECTIONS[number])) return c.json({error:'not_found'},404)
    const input=parsePageInput(new URL(c.req.url))
    if(!input) return c.json({error:'invalid_request'},400)
    try {
      const detail=await listCustomerSupportSection(id,section as typeof CUSTOMER_SUPPORT_SECTIONS[number],input,c.env)
      return detail ? c.json(detail) : c.json({error:'not_found'},404)
    }catch{console.error('Admin customer support section read failed.');return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/notification-metrics', async (c) => {
    try { return c.json(await getNotificationMetrics(c.env)) }
    catch { console.error('Admin notification metrics read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/financial-reconciliation', async (c) => {
    const actor=c.get('actionActor')
    if (!hasCapability(actor,'financial_reconciliation_view')) return c.json({ error:'forbidden' },403)
    const input=parseFinancialReconciliationPageInput(new URL(c.req.url))
    if (!input) return c.json({ error:'invalid_request' },400)
    try { return c.json(await listFinancialReconciliationConflicts(input,c.env)) }
    catch { console.error('Financial reconciliation queue read failed.'); return c.json({ error:'unavailable' },503) }
  })
  app.get('/api/admin/financial-reconciliation/:id', async (c) => {
    const actor=c.get('actionActor')
    if (!hasCapability(actor,'financial_reconciliation_view')) return c.json({ error:'forbidden' },403)
    const id=positiveId(c.req.param('id'))
    if (!id) return c.json({ error:'invalid_request' },400)
    try {
      const detail=await getFinancialReconciliationConflict(id,c.env)
      return detail ? c.json({ ...detail,canReview:hasCapability(actor,'financial_reconciliation_review') }) : c.json({ error:'not_found' },404)
    } catch { console.error('Financial reconciliation detail read failed.'); return c.json({ error:'unavailable' },503) }
  })
  app.get('/api/admin/notifications', async (c) => {
    const input = parseNotificationPageInput(new URL(c.req.url))
    if (!input) return c.json({ error: 'invalid_request' }, 400)
    try { const actor=c.get('actionActor');return c.json(await listOperationalNotifications(input,actor.subject,c.env)) }
    catch { console.error('Admin notifications read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/notifications/:id/audit', async (c) => {
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    try {
      const detail = await getNotificationDetail(id,c.get('actionActor').subject,c.env)
      if (!detail) {
        logAdminOperationalEvent({ event:'notification.audit', requestId, notificationId:id, outcome:'not_found', durationMs:Date.now()-startedAt })
        return c.json({ error: 'not_found' }, 404)
      }
      const items = await listNotificationActionAudit(id, c.env)
      logAdminOperationalEvent({ event:'notification.audit', requestId, notificationId:id, outcome:'success', durationMs:Date.now()-startedAt })
      return c.json({ items })
    } catch {
      logAdminOperationalEvent({ event:'notification.audit', requestId, notificationId:id, outcome:'unavailable', durationMs:Date.now()-startedAt })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.get('/api/admin/notifications/:id', async (c) => {
    const id = positiveId(c.req.param('id'))
    if (!id) return c.json({ error: 'invalid_request' }, 400)
    const requestId = crypto.randomUUID()
    const startedAt = Date.now()
    try {
      const detail = await getNotificationDetail(id,c.get('actionActor').subject,c.env)
      const outcome = detail ? 'success' : 'not_found'
      logAdminOperationalEvent({ event:'notification.detail', requestId, notificationId:id, outcome, durationMs:Date.now()-startedAt })
      return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404)
    } catch {
      logAdminOperationalEvent({ event:'notification.detail', requestId, notificationId:id, outcome:'unavailable', durationMs:Date.now()-startedAt })
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.post('/api/admin/read-state/notifications/:id',async c=>{
    const actor=c.get('actionActor'),id=positiveId(c.req.param('id'));if(!id)return c.json({error:'invalid_request'},400)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    const bounded=await readBoundedBody(c.req.raw,32).catch(()=>null);if(!bounded||!bounded.ok)return c.json({error:'invalid_request'},bounded?413:400);const body=parseJsonObject(bounded.bytes);if(!body||Object.keys(body).length)return c.json({error:'invalid_request'},400)
    try{if(!await markAdminNotificationRead(id,actor.subject,c.env))return c.json({error:'not_found'},404);return c.json({status:'read',unreadCounts:await getAdminUnreadCounts(actor.subject,c.env)})}catch{return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/analytics', async (c) => {
    if (!hasCapability(c.get('actionActor'),'business_analytics_view')) return c.json({error:'forbidden'},403)
    const period=parseAnalyticsPeriod(new URL(c.req.url))
    if(!period)return c.json({error:'invalid_request'},400)
    try { return c.json({...await getBusinessAnalytics(period,c.env),canManageExpenses:hasCapability(c.get('actionActor'),'expense_manage')}) }
    catch { console.error('Admin analytics read failed.'); return c.json({ error: 'unavailable' }, 503) }
  })
  app.get('/api/admin/analytics/acquisition-funnel',async c=>{
    if(!hasCapability(c.get('actionActor'),'business_analytics_view'))return c.json({error:'forbidden'},403)
    const input=parseChannelFunnelInput(new URL(c.req.url));if(!input)return c.json({error:'invalid_request'},400)
    try{return c.json(await getChannelFunnelAnalytics(input,c.env))}
    catch{console.error('Admin acquisition funnel read failed.');return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/treasury', async (c) => {
    if (!hasCapability(c.get('actionActor'),'business_analytics_view')) return c.json({error:'forbidden'},403)
    const url=new URL(c.req.url),period=parseAnalyticsPeriod(url),currency=parseTreasuryCurrency(url.searchParams.get('currency'))
    if(!period||currency===undefined)return c.json({error:'invalid_request'},400)
    try{return c.json(await getTreasury({period,currency},c.env))}
    catch{console.error('Admin treasury read failed.');return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/expenses', async (c) => {
    if (!hasCapability(c.get('actionActor'),'business_analytics_view')) return c.json({error:'forbidden'},403)
    const input=parseExpenseListInput(new URL(c.req.url))
    if(!input)return c.json({error:'invalid_request'},400)
    try{return c.json(await listExpenses(input,c.env))}catch{return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/expense-categories', async (c) => {
    if (!hasCapability(c.get('actionActor'),'business_analytics_view')) return c.json({error:'forbidden'},403)
    try{return c.json({...await listExpenseCategories(c.env),canManage:hasCapability(c.get('actionActor'),'expense_manage')})}
    catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/expenses', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'expense_manage'))return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if(!http.ok)return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseExpenseMutation(body);if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await createExpense({...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId:crypto.randomUUID()},c.env)
      if(result.resultCode==='category_unavailable'||result.resultCode==='linked_entity_not_found')return c.json({error:result.resultCode},409)
      return result.resultCode==='created'?c.json({status:result.resultCode,expenseId:result.expenseId},201):c.json({status:result.resultCode,expenseId:result.expenseId})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/expenses/:expenseId/correct', async (c) => {
    const actor=c.get('actionActor'),expenseId=positiveId(c.req.param('expenseId'))
    if(!hasCapability(actor,'expense_manage'))return c.json({error:'forbidden'},403)
    if(!expenseId)return c.json({error:'invalid_request'},400)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseExpenseMutation(body);if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await correctExpense(expenseId,{...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId:crypto.randomUUID()},c.env)
      if(result.resultCode==='not_found')return c.json({error:'not_found'},404)
      if(['conflict','category_unavailable','linked_entity_not_found'].includes(result.resultCode))return c.json({error:result.resultCode},409)
      return c.json({status:result.resultCode,expenseId:result.expenseId})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/expenses/:expenseId/void', async (c) => {
    const actor=c.get('actionActor'),expenseId=positiveId(c.req.param('expenseId'))
    if(!hasCapability(actor,'expense_manage'))return c.json({error:'forbidden'},403)
    if(!expenseId)return c.json({error:'invalid_request'},400)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseVoidExpense(body);if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await voidExpense(expenseId,{...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId:crypto.randomUUID()},c.env)
      if(result.resultCode==='not_found')return c.json({error:'not_found'},404)
      if(result.resultCode==='conflict')return c.json({error:'conflict'},409)
      return c.json({status:result.resultCode,expenseId:result.expenseId,voidedAt:result.voidedAt})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/expense-categories', async (c) => {
    const actor=c.get('actionActor');if(!hasCapability(actor,'expense_manage'))return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseCreateExpenseCategory(body);if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await createExpenseCategory({...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId:crypto.randomUUID()},c.env)
      if(result.resultCode==='conflict')return c.json({error:'conflict'},409)
      return result.resultCode==='created'?c.json({status:result.resultCode,categoryId:result.categoryId},201):c.json({status:result.resultCode,categoryId:result.categoryId})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/expense-categories/:categoryId', async (c) => {
    const actor=c.get('actionActor'),categoryId=positiveId(c.req.param('categoryId'))
    if(!hasCapability(actor,'expense_manage'))return c.json({error:'forbidden'},403)
    if(!categoryId)return c.json({error:'invalid_request'},400)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin);if(!http.ok)return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseUpdateExpenseCategory(body);if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await updateExpenseCategory(categoryId,{...parsed,actorSubject:actor.subject,actorEmail:actor.email,requestId:crypto.randomUUID()},c.env)
      if(result.resultCode==='not_found')return c.json({error:'not_found'},404)
      if(result.resultCode==='stale')return c.json({error:'conflict'},409)
      return c.json({status:result.resultCode,categoryId:result.categoryId,updatedAt:result.updatedAt})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.get('/api/admin/settings', async (c) => {
    try { return c.json({ ...(await getReadOnlySettings(c.env)), canManage: hasCapability(c.get('actionActor'),'business_settings_manage') }) }
    catch { return c.json({ error: 'unavailable' }, 503) }
  })
  app.post('/api/admin/actions/settings/minimum-withdrawal', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'business_settings_manage')) return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if(!http.ok) return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseMinimumWithdrawalAction(body)
    if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await updateMinimumWithdrawal({...parsed,actorSubject:actor.subject,actorEmail:actor.email,actorRole:'finance',requestId:crypto.randomUUID()},c.env)
      if(result.result_code==='stale')return c.json({error:'stale_setting_version',currentVersionId:result.version_id},409)
      return c.json({status:result.result_code,versionId:result.version_id,value:result.value})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.post('/api/admin/actions/settings/customer-share', async (c) => {
    const actor=c.get('actionActor')
    if(!hasCapability(actor,'business_settings_manage')) return c.json({error:'forbidden'},403)
    const http=validateActionHttpRequest(c.req.raw,new URL(c.req.url).origin)
    if(!http.ok) return c.json({error:http.error},403)
    let body:unknown;try{body=await c.req.json()}catch{return c.json({error:'invalid_request'},400)}
    const parsed=parseCustomerShareAction(body)
    if(!parsed)return c.json({error:'invalid_request'},400)
    try{
      const result=await updateCustomerShare({...parsed,actorSubject:actor.subject,actorEmail:actor.email,actorRole:'finance',requestId:crypto.randomUUID()},c.env)
      if(result.result_code==='stale')return c.json({error:'stale_setting_version',currentVersionId:result.version_id},409)
      return c.json({status:result.result_code,versionId:result.version_id,value:result.value})
    }catch{return c.json({error:'unavailable'},503)}
  })
  app.all('/api/admin/*', (c) => c.json({ error: 'not_found' }, 404))
  app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))
  return app
}

export default createAdminApp(verifyAccessJwt,resolveAccessIdentity,resolveAdminPrincipal,true)
