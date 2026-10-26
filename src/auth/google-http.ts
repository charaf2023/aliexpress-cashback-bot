import { normalizeCustomerLocale } from '../i18n/customer'
import { requireCustomerWebOrigin, requireGoogleAuthConfig, safeInternalReturnPath, type CustomerAuthEnv } from './config'
import { createOpaqueToken, createPkceChallenge, sha256Base64Url, timingSafeEqualText } from './crypto'
import { buildGoogleAuthorizationUrl, exchangeGoogleAuthorizationCode, GoogleOidcError, verifyGoogleIdToken, type VerifiedGoogleIdentity } from './google-oidc'
import { createCustomerAuthStore, type CustomerAuthStore, type OidcFlowClaimFailureReason } from './store'
import { createCustomerIdentityStore, type CustomerIdentityStore, type PendingIdentityId } from './identity-store'
import { authJson, clearHostCookie, configuredRequestOrigin, cookieValue, hostCookie,
  issueCustomerSessionRedirect, PENDING_IDENTITY_COOKIE, PENDING_IDENTITY_CSRF_COOKIE,
  PENDING_IDENTITY_SECONDS, resolveCustomerSession } from './http'
import {
  applicationRateLimitResponse,
  applyApplicationRateLimit,
  type PhaseARateLimitEnv,
} from '../abuse/rate-limit'
import { parseJsonObject, payloadTooLargeResponse, readBoundedBody } from '../http/bounded-body'
import { checkFeatureControl, featureTemporarilyUnavailableResponse, type FeatureControlEnv } from '../feature-controls/service'
import { bindPendingTelegramAcquisitionByIdentity, linkPendingTelegramAcquisition } from '../acquisition/service'

const GOOGLE_FLOW_COOKIE = '__Host-cashly_oidc_google'
const FLOW_SECONDS = 10 * 60
export const IDENTITY_DECISION_BODY_BYTE_CAP = 1024
type GoogleAuthEnv = CustomerAuthEnv & FeatureControlEnv

type GoogleCallbackRejectionReason =
  | 'provider_error'
  | 'missing_code'
  | 'oversized_code'
  | 'missing_state'
  | 'invalid_state_format'
  | 'missing_or_invalid_flow_cookie'
  | OidcFlowClaimFailureReason
  | 'provider_mismatch'

function logGoogleCallbackRejected(
  request: Request,
  reason: GoogleCallbackRejectionReason,
  flowCookiePresent: boolean,
): void {
  const url = new URL(request.url)
  console.warn(JSON.stringify({
    event: 'google_callback_rejected',
    reason,
    route_category: 'google_callback',
    http_status: 400,
    code_present: url.searchParams.has('code'),
    state_present: url.searchParams.has('state'),
    flow_cookie_present: flowCookiePresent,
  }))
}

function logGoogleAuthEvent(
  request: Request,
  event: 'google_auth_flow_created' | 'google_callback_received' | 'google_callback_flow_claimed',
  details: Record<string, string | number | boolean | undefined> = {},
): void {
  void request
  console.log(JSON.stringify({
    event,
    route_category: event === 'google_auth_flow_created' ? 'google_start' : 'google_callback',
    ...details,
  }))
}

export type GoogleAuthDependencies = {
  authStore: CustomerAuthStore
  identityStore: CustomerIdentityStore
  now(): Date
  randomToken(): string
  exchangeCode: typeof exchangeGoogleAuthorizationCode
  verifyToken(input: Parameters<typeof verifyGoogleIdToken>[0]): Promise<VerifiedGoogleIdentity>
}

function deps(env: CustomerAuthEnv, overrides?: Partial<GoogleAuthDependencies>): GoogleAuthDependencies {
  return {
    authStore: overrides?.authStore ?? createCustomerAuthStore(env),
    identityStore: overrides?.identityStore ?? createCustomerIdentityStore(env),
    now: overrides?.now ?? (() => new Date()),
    randomToken: overrides?.randomToken ?? (() => createOpaqueToken()),
    exchangeCode: overrides?.exchangeCode ?? exchangeGoogleAuthorizationCode,
    verifyToken: overrides?.verifyToken ?? verifyGoogleIdToken,
  }
}

function unavailable() { return authJson({ error: 'authentication_unavailable' }, 503) }

export async function startGoogleWebLogin(request: Request, env: GoogleAuthEnv, overrides?: Partial<GoogleAuthDependencies>): Promise<Response> {
  let config: ReturnType<typeof requireGoogleAuthConfig>
  try { config = requireGoogleAuthConfig(env) } catch { return unavailable() }
  if (!configuredRequestOrigin(request, config.webOrigin)) return authJson({ error: 'invalid_origin' }, 403)
  if (!(await checkFeatureControl('GOOGLE_SIGN_IN', env, 'google_sign_in')).enabled) return featureTemporarilyUnavailableResponse()
  const d = deps(env, overrides)
  const now = d.now()
  const url = new URL(request.url)
  const intent = url.searchParams.get('intent')
  let purpose: 'login' | 'link_session' | 'link_pending' = 'login'
  let targetUserId: number | null = null
  let pendingIdentityId: PendingIdentityId | null = null
  let locale = normalizeCustomerLocale(url.searchParams.get('locale'))
  let returnPath = safeInternalReturnPath(url.searchParams.get('return_to') ?? '/app')
  if ((intent === 'connect' || intent === 'link_pending')
    && !(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) {
    return featureTemporarilyUnavailableResponse()
  }
  if (intent === 'connect') {
    const session = await resolveCustomerSession(request, env, { store: d.authStore, now: d.now })
    if (!session.ok) return authJson({ error: session.error }, session.error === 'invalid_origin' ? 403 : 401)
    purpose = 'link_session'; targetUserId = session.session.userId; locale = session.session.locale; returnPath = '/app/account'
  } else if (intent === 'link_pending') {
    const rawToken = url.searchParams.get('token') ?? cookieValue(request, PENDING_IDENTITY_COOKIE)
    if (!rawToken || !/^[A-Za-z0-9_-]{43,128}$/.test(rawToken)) return authJson({ error: 'invalid_or_expired_link' }, 400)
    const pending = await d.identityStore.startPendingLink(await sha256Base64Url(rawToken), 'telegram')
    if (!pending) return authJson({ error: 'invalid_or_expired_link' }, 400)
    purpose = 'link_pending'; pendingIdentityId = pending.id; locale = pending.locale; returnPath = pending.returnPath
  } else if (intent !== null) return authJson({ error: 'invalid_login_intent' }, 400)

  const state = d.randomToken(); const verifier = d.randomToken(); const nonce = d.randomToken()
  try {
    await d.authStore.cleanupExpired(now)
    await d.authStore.createFlow({ stateHash: await sha256Base64Url(state), verifierHash: await sha256Base64Url(verifier),
      nonceHash: await sha256Base64Url(nonce), returnPath, createdAt: now,
      expiresAt: new Date(now.getTime() + FLOW_SECONDS * 1000), provider: 'google', purpose,
      targetUserId, pendingIdentityId })
  } catch { return unavailable() }
  logGoogleAuthEvent(request, 'google_auth_flow_created', { provider: 'google', purpose, http_status: 302 })
  const location = buildGoogleAuthorizationUrl({ config, state, nonce, codeChallenge: await createPkceChallenge(verifier) })
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store',
    'referrer-policy': 'no-referrer', 'set-cookie': hostCookie(GOOGLE_FLOW_COOKIE, verifier, FLOW_SECONDS, true, 'Lax') } })
}

export async function completeGoogleWebLogin(request: Request, env: GoogleAuthEnv, overrides?: Partial<GoogleAuthDependencies>): Promise<Response> {
  let config: ReturnType<typeof requireGoogleAuthConfig>
  try { config = requireGoogleAuthConfig(env) } catch { return unavailable() }
  if (!configuredRequestOrigin(request, config.webOrigin)) return authJson({ error: 'invalid_origin' }, 403)
  const url = new URL(request.url); const code = url.searchParams.get('code'); const state = url.searchParams.get('state')
  const verifier = cookieValue(request, GOOGLE_FLOW_COOKIE)
  if (url.searchParams.has('error')) {
    logGoogleCallbackRejected(request, 'provider_error', verifier !== null)
    return authJson({ error: 'invalid_login_callback' }, 400)
  }
  if (!code) {
    logGoogleCallbackRejected(request, 'missing_code', verifier !== null)
    return authJson({ error: 'invalid_login_callback' }, 400)
  }
  if (code.length > 4096) {
    logGoogleCallbackRejected(request, 'oversized_code', verifier !== null)
    return authJson({ error: 'invalid_login_callback' }, 400)
  }
  if (!state) {
    logGoogleCallbackRejected(request, 'missing_state', verifier !== null)
    return authJson({ error: 'invalid_login_callback' }, 400)
  }
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(state)) {
    logGoogleCallbackRejected(request, 'invalid_state_format', verifier !== null)
    return authJson({ error: 'invalid_login_callback' }, 400)
  }
  if (!verifier) {
    logGoogleCallbackRejected(request, 'missing_or_invalid_flow_cookie', false)
    return authJson({ error: 'invalid_login_callback' }, 400)
  }
  logGoogleAuthEvent(request, 'google_callback_received', {
    code_present: true,
    state_present: true,
    flow_cookie_present: true,
  })
  const d = deps(env, overrides); const now = d.now()
  const stateHash = await sha256Base64Url(state)
  const verifierHash = await sha256Base64Url(verifier)
  let flow
  try { flow = await d.authStore.claimFlow(stateHash, verifierHash, now) }
  catch { return unavailable() }
  if (!flow) {
    let reason: OidcFlowClaimFailureReason = 'flow_claim_failed'
    try {
      reason = await d.authStore.classifyFlowClaimFailure?.(stateHash, verifierHash, now)
        ?? 'flow_claim_failed'
    } catch { /* Diagnostic classification must never alter callback behavior. */ }
    logGoogleCallbackRejected(request, reason, true)
    return authJson({ error: 'invalid_or_expired_login' }, 400)
  }
  logGoogleAuthEvent(request, 'google_callback_flow_claimed', {
    provider: flow.provider,
    purpose: flow.purpose,
  })
  if (flow.provider !== 'google') {
    logGoogleCallbackRejected(request, 'provider_mismatch', true)
    return authJson({ error: 'invalid_or_expired_login' }, 400)
  }
  try {
    const idToken = await d.exchangeCode(config, code, verifier)
    const google = await d.verifyToken({ idToken, clientId: config.clientId,
      expectedNonceHash: flow.nonceHash, flowCreatedAt: flow.createdAt, now })
    const identity = { provider: 'google' as const, subject: google.subject }
    const recordVerifiedEmail = async () => {
      if (google.emailVerified && google.email) {
        try { await d.identityStore.recordVerifiedGoogleEmail?.(google.subject, google.email) }
        catch { console.warn('Verified Google email recording failed.', { error_category: 'identity_email_storage' }) }
      }
    }
    let userId: number | null
    if (flow.purpose === 'link_session') {
      if (!(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) return featureTemporarilyUnavailableResponse()
      if (!flow.targetUserId) throw new Error('Missing link target.')
      await d.identityStore.attachIdentity(flow.targetUserId, identity); userId = flow.targetUserId
      await recordVerifiedEmail()
    } else if (flow.purpose === 'link_pending') {
      if (!(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) return featureTemporarilyUnavailableResponse()
      if (!flow.pendingIdentityId) throw new Error('Missing pending identity.')
      userId = (await d.identityStore.linkPendingToVerified(flow.pendingIdentityId, identity)).user_id
      await recordVerifiedEmail()
      try {
        await bindPendingTelegramAcquisitionByIdentity(userId, flow.pendingIdentityId, env)
      } catch {
        console.warn('Pending Telegram acquisition binding failed.', { error_category: 'acquisition_storage' })
      }
    } else {
      userId = await d.identityStore.resolveIdentity(identity)
      if (userId === null) {
        const pendingToken = d.randomToken(); const pendingCsrf = d.randomToken()
        await d.identityStore.createPending({ tokenHash: await sha256Base64Url(pendingToken),
          csrfHash: await sha256Base64Url(pendingCsrf), identity,
          locale: normalizeCustomerLocale(new URL(flow.returnPath, config.webOrigin).searchParams.get('locale')),
          returnPath: flow.returnPath, createdAt: now,
          expiresAt: new Date(now.getTime() + PENDING_IDENTITY_SECONDS * 1000) })
        await recordVerifiedEmail()
        const headers = new Headers({ location: `${config.webOrigin}/auth/identity/decision`,
          'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
        headers.append('set-cookie', clearHostCookie(GOOGLE_FLOW_COOKIE, true, 'Lax'))
        headers.append('set-cookie', hostCookie(PENDING_IDENTITY_COOKIE, pendingToken, PENDING_IDENTITY_SECONDS, true, 'Lax'))
        headers.append('set-cookie', hostCookie(PENDING_IDENTITY_CSRF_COOKIE, pendingCsrf, PENDING_IDENTITY_SECONDS, false, 'Strict'))
        return new Response(null, { status: 303, headers })
      }
      await recordVerifiedEmail()
    }
    if (await d.identityStore.accountState?.(userId) === 'blocked') throw new Error('customer_account_blocked')
    const response = await issueCustomerSessionRedirect({ request, userId, returnPath: flow.returnPath,
      webOrigin: config.webOrigin, store: d.authStore, now, randomToken: d.randomToken, acquisitionEnv: env })
    response.headers.append('set-cookie', clearHostCookie(GOOGLE_FLOW_COOKIE, true, 'Lax'))
    return response
  } catch (error) {
    if (error instanceof GoogleOidcError) {
      if (error.category === 'provider_unavailable') console.error(JSON.stringify({
        event:'auth_provider_failure',component:'authentication',provider:'google',operation:'callback',outcome:'failed',failure_category:'provider_unavailable',
      }))
      return authJson({ error: error.category === 'provider_unavailable'
        ? 'authentication_unavailable' : 'invalid_identity' }, error.category === 'provider_unavailable' ? 503 : 401)
    }
    if (error instanceof Error && error.message === 'customer_account_blocked') return new Response(null, {
      status: 303, headers: { location: `${config.webOrigin}/auth/identity/blocked`, 'cache-control': 'no-store' },
    })
    console.error('Google identity resolution failed.', { error_category: 'identity_conflict_or_storage' })
    return new Response(null, { status: 303, headers: { location: `${config.webOrigin}/auth/identity/conflict`,
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
  }
}

function pendingCsrfValid(request: Request, pendingCsrfHash: string): Promise<boolean> {
  const cookie = cookieValue(request, PENDING_IDENTITY_CSRF_COOKIE)
  const header = request.headers.get('x-csrf-token')
  return Promise.resolve(Boolean(cookie && header && timingSafeEqualText(cookie, header)))
    .then(async valid => valid && timingSafeEqualText(await sha256Base64Url(header!), pendingCsrfHash))
}

export async function getPendingIdentityDecision(request: Request, env: GoogleAuthEnv, overrides?: Partial<GoogleAuthDependencies>): Promise<Response> {
  let origin: string
  try { origin = requireCustomerWebOrigin(env) } catch { return unavailable() }
  if (!configuredRequestOrigin(request, origin)) return authJson({ error: 'invalid_origin' }, 403)
  const token = cookieValue(request, PENDING_IDENTITY_COOKIE)
  if (!token) return authJson({ error: 'invalid_or_expired_link' }, 400)
  const pending = await deps(env, overrides).identityStore.getPending(await sha256Base64Url(token)).catch(() => null)
  return pending ? authJson({ provider: pending.provider, locale: pending.locale }, 200)
    : authJson({ error: 'invalid_or_expired_link' }, 400)
}

export function pendingIdentityDecisionEnvelope(
  request: Request,
  env: GoogleAuthEnv,
): { origin: string } | { response: Response } {
  let origin: string
  try { origin = requireCustomerWebOrigin(env) } catch { return { response: unavailable() } }
  if (!configuredRequestOrigin(request, origin) || request.headers.get('origin') !== origin) {
    return { response: authJson({ error: 'invalid_origin' }, 403) }
  }
  if (request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() !== 'application/json') {
    return { response: authJson({ error: 'invalid_request' }, 415) }
  }
  return { origin }
}

export async function postPendingIdentityDecision(request: Request, env: GoogleAuthEnv, overrides?: Partial<GoogleAuthDependencies>): Promise<Response> {
  const envelope = pendingIdentityDecisionEnvelope(request, env)
  if ('response' in envelope) return envelope.response
  const { origin } = envelope
  const token = cookieValue(request, PENDING_IDENTITY_COOKIE)
  if (!token) return authJson({ error: 'invalid_or_expired_link' }, 400)
  let bounded
  try { bounded = await readBoundedBody(request, IDENTITY_DECISION_BODY_BYTE_CAP) }
  catch { return authJson({ error: 'invalid_request' }, 400) }
  if (!bounded.ok) return payloadTooLargeResponse()
  const d = deps(env, overrides); const tokenHash = await sha256Base64Url(token)
  const pending = await d.identityStore.getPending(tokenHash).catch(() => null)
  if (!pending || !pending.csrfHash || !(await pendingCsrfValid(request, pending.csrfHash))) return authJson({ error: 'invalid_csrf' }, 403)
  const limitEnv = env as CustomerAuthEnv & PhaseARateLimitEnv
  const limited = await applyApplicationRateLimit({
    category: 'identity_decision',
    subject: await sha256Base64Url(String(pending.id)),
    burst: limitEnv.IDENTITY_DECISION_BURST_LIMITER,
    minute: limitEnv.IDENTITY_DECISION_MINUTE_LIMITER,
  })
  if (limited !== 'allowed') return applicationRateLimitResponse(limited)
  const body = parseJsonObject(bounded.bytes) as { action?: unknown } | null
  if (body?.action === 'link_existing' && pending.provider === 'google') {
    return authJson({ location: '/auth/telegram/start?intent=link_pending' }, 200)
  }
  if (body?.action === 'link_existing' && pending.provider === 'telegram') {
    return authJson({ location: '/auth/google/start?intent=link_pending' }, 200)
  }
  if (body?.action !== 'create_new') return authJson({ error: 'invalid_action' }, 422)
  if (!(await checkFeatureControl('NEW_ACCOUNT_CREATION', env, 'new_account_creation')).enabled) {
    return featureTemporarilyUnavailableResponse()
  }
  try {
    const created = await d.identityStore.createPendingCustomer(tokenHash, pending.provider)
    const sessionResponse = await issueCustomerSessionRedirect({ request, userId: created.user_id, returnPath: '/auth/onboarding/country',
      webOrigin: origin, store: d.authStore, now: d.now(), randomToken: d.randomToken, acquisitionEnv: env })
    // This response is consumed by the identity-decision fetch, unlike an OAuth
    // callback redirect. Only this transaction has proven a new user was made.
    const headers = new Headers(sessionResponse.headers)
    const location = headers.get('location')
    if (!location) throw new Error('New customer session redirect is unavailable.')
    headers.delete('location')
    headers.set('content-type', 'application/json; charset=utf-8')
    return new Response(JSON.stringify({ location, accountCreated: true }), { status: 200, headers })
  } catch {
    console.error('New Google customer creation failed.', { error_category: 'identity_conflict_or_storage' })
    return authJson({ error: 'identity_conflict' }, 409)
  }
}

export async function getConnectedProviders(request: Request, env: GoogleAuthEnv, overrides?: Partial<GoogleAuthDependencies>): Promise<Response> {
  const d = deps(env, overrides)
  const session = await resolveCustomerSession(request, env, { store: d.authStore, now: d.now })
  if (!session.ok) return authJson({ error: session.error }, session.error === 'invalid_origin' ? 403 : session.error === 'unauthenticated' ? 401 : 503)
  const limitEnv = env as CustomerAuthEnv & PhaseARateLimitEnv
  const limited = await applyApplicationRateLimit({
    category: 'customer_read',
    subject: String(session.session.userId),
    burst: limitEnv.CUSTOMER_READ_BURST_LIMITER,
    minute: limitEnv.CUSTOMER_READ_MINUTE_LIMITER,
  })
  if (limited !== 'allowed') return applicationRateLimitResponse(limited)
  try {
    const connected = await d.identityStore.connectedProviders(session.session.userId)
    return authJson({ telegram: connected.includes('telegram'), google: connected.includes('google') }, 200)
  } catch { return unavailable() }
}

export async function createTelegramToGoogleLink(input: {
  telegramUserId: string; username: string | null; locale: 'ar' | 'en' | 'fr'
}, env: GoogleAuthEnv, overrides?: Partial<GoogleAuthDependencies>): Promise<string> {
  if (!(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) {
    throw new Error('feature_temporarily_unavailable')
  }
  const origin = requireCustomerWebOrigin(env)
  const d = deps(env, overrides); const now = d.now(); const token = d.randomToken(); const csrf = d.randomToken()
  const pendingIdentityId = await d.identityStore.createPending({ tokenHash: await sha256Base64Url(token),
    csrfHash: await sha256Base64Url(csrf),
    identity: { provider: 'telegram', subject: null, providerUserId: input.telegramUserId, username: input.username },
    locale: input.locale, returnPath: '/app/account', createdAt: now,
    expiresAt: new Date(now.getTime() + PENDING_IDENTITY_SECONDS * 1000) })
  try {
    await linkPendingTelegramAcquisition(input.telegramUserId, pendingIdentityId, env)
  } catch {
    console.warn('Pending Telegram acquisition association failed.', { error_category: 'acquisition_storage' })
  }
  return `${origin}/auth/google/start?intent=link_pending&token=${encodeURIComponent(token)}`
}

export const googleAuthCookieNames = { flow: GOOGLE_FLOW_COOKIE,
  pending: PENDING_IDENTITY_COOKIE, pendingCsrf: PENDING_IDENTITY_CSRF_COOKIE } as const
