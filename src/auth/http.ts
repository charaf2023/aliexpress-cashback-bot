import { normalizeCustomerLocale, type CustomerLocale } from '../i18n/customer'
import { requireCustomerAuthConfig, requireCustomerWebOrigin, safeInternalReturnPath, type CustomerAuthEnv } from './config'
import {
  createOpaqueToken,
  createPkceChallenge,
  sha256Base64Url,
  timingSafeEqualText,
} from './crypto'
import { createCustomerAuthStore, type CustomerAuthStore, type OidcFlowRecord } from './store'
import {
  buildTelegramAuthorizationUrl,
  exchangeTelegramAuthorizationCode,
  TelegramOidcError,
  verifyTelegramIdToken,
  type VerifiedTelegramIdentity,
} from './telegram-oidc'
import { createCustomerIdentityStore, type CustomerIdentityStore, type PendingIdentityId } from './identity-store'
import {
  applicationRateLimitResponse,
  applyApplicationRateLimit,
  type PhaseARateLimitEnv,
} from '../abuse/rate-limit'
import { checkFeatureControl, featureTemporarilyUnavailableResponse, type FeatureControlEnv } from '../feature-controls/service'
import { bindWebAcquisitionFromRequest, clearAcquisitionCookie } from '../acquisition/http'
import type { AcquisitionEnv } from '../acquisition/service'

const FLOW_COOKIE = '__Host-cashly_oidc'
const SESSION_COOKIE = '__Host-cashly_session'
const CSRF_COOKIE = '__Host-cashly_csrf'
const FLOW_SECONDS = 10 * 60
const SESSION_SECONDS = 30 * 24 * 60 * 60
const HANDOFF_SECONDS = 3 * 60
export const PENDING_IDENTITY_SECONDS = 10 * 60
export const PENDING_IDENTITY_COOKIE = '__Host-cashly_pending'
export const PENDING_IDENTITY_CSRF_COOKIE = '__Host-cashly_pending_csrf'
type CustomerAuthFeatureEnv = CustomerAuthEnv & FeatureControlEnv

type AuthDependencies = {
  store: CustomerAuthStore
  now(): Date
  randomToken(): string
  exchangeCode(config: ReturnType<typeof requireCustomerAuthConfig>, code: string, verifier: string): Promise<string>
  verifyToken(input: {
    idToken: string
    clientId: string
    expectedNonceHash: string
    flowCreatedAt: Date
    now: Date
  }): Promise<VerifiedTelegramIdentity>
  identityStore: CustomerIdentityStore
}

function dependencies(env: CustomerAuthEnv, overrides?: Partial<AuthDependencies>): AuthDependencies {
  const authStore = overrides?.store ?? createCustomerAuthStore(env)
  const compatibilityIdentityStore: CustomerIdentityStore | null = overrides?.store && !overrides.identityStore ? {
    async resolveIdentity(identity) {
      if (identity.provider !== 'telegram' || !identity.subject || !identity.providerUserId) return null
      return (await authStore.resolveTelegramIdentity({ subject: identity.subject,
        telegramUserId: identity.providerUserId, username: identity.username ?? null })).userId
    },
    async connectedProviders() { return ['telegram'] },
    async attachIdentity() { return 'linked' },
    async createPending() { throw new Error('Pending identities are not configured in this test.') },
    async getPending() { return null },
    async startPendingLink() { return null },
    async createPendingCustomer() { throw new Error('Pending identities are not configured in this test.') },
    async linkPendingToVerified() { throw new Error('Identity linking is not configured in this test.') },
  } : null
  return {
    store: authStore,
    now: overrides?.now ?? (() => new Date()),
    randomToken: overrides?.randomToken ?? (() => createOpaqueToken()),
    exchangeCode: overrides?.exchangeCode ?? exchangeTelegramAuthorizationCode,
    verifyToken: overrides?.verifyToken ?? verifyTelegramIdToken,
    identityStore: overrides?.identityStore ?? compatibilityIdentityStore ?? createCustomerIdentityStore(env),
  }
}

export function authJson(body: object, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  })
}
const json = authJson

export function configuredRequestOrigin(request: Request, expectedOrigin: string): boolean {
  try {
    return new URL(request.url).origin === expectedOrigin
  } catch {
    return false
  }
}

export function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue
    const value = part.slice(separator + 1).trim()
    return /^[A-Za-z0-9_-]{43,128}$/.test(value) ? value : null
  }
  return null
}

export function hostCookie(name: string, value: string, maxAge: number, httpOnly: boolean, sameSite: 'Lax' | 'Strict'): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; ${httpOnly ? 'HttpOnly; ' : ''}SameSite=${sameSite}`
}

export function clearHostCookie(name: string, httpOnly: boolean, sameSite: 'Lax' | 'Strict'): string {
  return hostCookie(name, '', 0, httpOnly, sameSite)
}

function configurationError(): Response {
  return authJson({ error: 'authentication_unavailable' }, 503)
}

export async function issueCustomerSessionRedirect(input: {
  request: Request; userId: number; returnPath: string; webOrigin: string
  store: CustomerAuthStore; now: Date; randomToken(): string; acquisitionEnv?: AcquisitionEnv
}): Promise<Response> {
  const existingSession = cookieValue(input.request, SESSION_COOKIE)
  if (existingSession) await input.store.revokeSession(await sha256Base64Url(existingSession), input.now)
  const sessionToken = input.randomToken()
  const csrfToken = input.randomToken()
  await input.store.createSession({ userId: input.userId,
    tokenHash: await sha256Base64Url(sessionToken), csrfHash: await sha256Base64Url(csrfToken),
    createdAt: input.now, expiresAt: new Date(input.now.getTime() + SESSION_SECONDS * 1000) })
  const headers = new Headers({ location: `${input.webOrigin}${safeInternalReturnPath(input.returnPath)}`,
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
  headers.append('set-cookie', hostCookie(SESSION_COOKIE, sessionToken, SESSION_SECONDS, true, 'Lax'))
  headers.append('set-cookie', hostCookie(CSRF_COOKIE, csrfToken, SESSION_SECONDS, false, 'Strict'))
  headers.append('set-cookie', clearHostCookie(PENDING_IDENTITY_COOKIE, true, 'Lax'))
  headers.append('set-cookie', clearHostCookie(PENDING_IDENTITY_CSRF_COOKIE, false, 'Strict'))
  if (input.acquisitionEnv) {
    try {
      const acquisitionCookie = await bindWebAcquisitionFromRequest(input.request, input.userId, input.acquisitionEnv)
      if (acquisitionCookie) headers.append('set-cookie', acquisitionCookie)
    } catch {
      console.warn('Acquisition binding failed.', { error_category: 'acquisition_storage' })
    }
  }
  return new Response(null, { status: 303, headers })
}

export async function startTelegramWebLogin(
  request: Request,
  env: CustomerAuthFeatureEnv,
  overrides?: Partial<AuthDependencies>,
): Promise<Response> {
  let config: ReturnType<typeof requireCustomerAuthConfig>
  try {
    config = requireCustomerAuthConfig(env)
  } catch {
    return configurationError()
  }
  if (!configuredRequestOrigin(request, config.webOrigin)) {
    return json({ error: 'invalid_origin' }, 403)
  }
  if (!(await checkFeatureControl('TELEGRAM_SIGN_IN', env, 'telegram_sign_in')).enabled) {
    return featureTemporarilyUnavailableResponse()
  }
  const now = (overrides?.now ?? (() => new Date()))()
  const deps = dependencies(env, overrides)
  const state = deps.randomToken()
  const verifier = deps.randomToken()
  const nonce = deps.randomToken()
  const url = new URL(request.url)
  const returnPath = safeInternalReturnPath(url.searchParams.get('return_to'))
  const intent = url.searchParams.get('intent')
  if ((intent === 'connect' || intent === 'link_pending')
    && !(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) {
    return featureTemporarilyUnavailableResponse()
  }
  let purpose: OidcFlowRecord['purpose'] = 'login'
  let targetUserId: number | null = null
  let pendingIdentityId: PendingIdentityId | null = null
  if (intent === 'connect') {
    const session = await currentSession(request, deps.store, now).catch(() => null)
    if (!session) return json({ error: 'unauthenticated' }, 401)
    purpose = 'link_session'
    targetUserId = session.userId
  } else if (intent === 'link_pending') {
    const pendingToken = cookieValue(request, PENDING_IDENTITY_COOKIE)
    if (!pendingToken) return json({ error: 'invalid_or_expired_link' }, 400)
    const pending = await deps.identityStore.startPendingLink(await sha256Base64Url(pendingToken), 'google')
    if (!pending) return json({ error: 'invalid_or_expired_link' }, 400)
    purpose = 'link_pending'
    pendingIdentityId = pending.id
  } else if (intent !== null) {
    return json({ error: 'invalid_login_intent' }, 400)
  }
  try {
    await deps.store.cleanupExpired(now)
    await deps.store.createFlow({
      stateHash: await sha256Base64Url(state),
      verifierHash: await sha256Base64Url(verifier),
      nonceHash: await sha256Base64Url(nonce),
      returnPath,
      createdAt: now,
      expiresAt: new Date(now.getTime() + FLOW_SECONDS * 1000),
      provider: 'telegram',
      purpose,
      targetUserId,
      pendingIdentityId,
    })
  } catch {
    return configurationError()
  }
  const location = buildTelegramAuthorizationUrl({
    config,
    state,
    nonce,
    codeChallenge: await createPkceChallenge(verifier),
  })
  return new Response(null, {
    status: 302,
    headers: {
      location,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'set-cookie': hostCookie(FLOW_COOKIE, verifier, FLOW_SECONDS, true, 'Lax'),
    },
  })
}

export async function completeTelegramWebLogin(
  request: Request,
  env: CustomerAuthFeatureEnv,
  overrides?: Partial<AuthDependencies>,
): Promise<Response> {
  let config: ReturnType<typeof requireCustomerAuthConfig>
  try {
    config = requireCustomerAuthConfig(env)
  } catch {
    return configurationError()
  }
  if (!configuredRequestOrigin(request, config.webOrigin)) {
    return json({ error: 'invalid_origin' }, 403)
  }
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const verifier = cookieValue(request, FLOW_COOKIE)
  if (url.searchParams.has('error') || !code || code.length > 4096
    || !state || !/^[A-Za-z0-9_-]{43,128}$/.test(state) || !verifier) {
    return json({ error: 'invalid_login_callback' }, 400)
  }
  const deps = dependencies(env, overrides)
  const now = deps.now()
  let flow
  try {
    flow = await deps.store.claimFlow(
      await sha256Base64Url(state),
      await sha256Base64Url(verifier),
      now,
    )
  } catch {
    return configurationError()
  }
  if (!flow) return json({ error: 'invalid_or_expired_login' }, 400)
  if (flow.provider !== 'telegram') return json({ error: 'invalid_login_callback' }, 400)

  try {
    const idToken = await deps.exchangeCode(config, code, verifier)
    const identity = await deps.verifyToken({
      idToken,
      clientId: config.clientId,
      expectedNonceHash: flow.nonceHash,
      flowCreatedAt: flow.createdAt,
      now,
    })
    const verified = { provider: 'telegram' as const, subject: identity.subject,
      providerUserId: identity.telegramUserId, username: identity.username }
    let userId: number | null = null
    if (flow.purpose === 'link_session') {
      if (!(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) return featureTemporarilyUnavailableResponse()
      if (!flow.targetUserId) throw new Error('Missing link target.')
      await deps.identityStore.attachIdentity(flow.targetUserId, verified)
      userId = flow.targetUserId
    } else if (flow.purpose === 'link_pending') {
      if (!(await checkFeatureControl('IDENTITY_LINKING', env, 'identity_linking')).enabled) return featureTemporarilyUnavailableResponse()
      if (!flow.pendingIdentityId) throw new Error('Missing pending identity.')
      userId = (await deps.identityStore.linkPendingToVerified(flow.pendingIdentityId, verified)).user_id
    } else {
      userId = await deps.identityStore.resolveIdentity(verified)
      if (userId === null) {
        const pendingToken = deps.randomToken()
        const pendingCsrf = deps.randomToken()
        await deps.identityStore.createPending({
          tokenHash: await sha256Base64Url(pendingToken), csrfHash: await sha256Base64Url(pendingCsrf),
          identity: verified,
          locale: normalizeCustomerLocale(new URL(flow.returnPath, config.webOrigin).searchParams.get('locale')),
          returnPath: flow.returnPath, createdAt: now,
          expiresAt: new Date(now.getTime() + PENDING_IDENTITY_SECONDS * 1000),
        })
        const headers = new Headers({ location: `${config.webOrigin}/auth/identity/telegram-decision`,
          'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
        headers.append('set-cookie', clearHostCookie(FLOW_COOKIE, true, 'Lax'))
        headers.append('set-cookie', hostCookie(PENDING_IDENTITY_COOKIE, pendingToken, PENDING_IDENTITY_SECONDS, true, 'Lax'))
        headers.append('set-cookie', hostCookie(PENDING_IDENTITY_CSRF_COOKIE, pendingCsrf, PENDING_IDENTITY_SECONDS, false, 'Strict'))
        return new Response(null, { status: 303, headers })
      }
    }
    if (await deps.identityStore.accountState?.(userId) === 'blocked') throw new Error('customer_account_blocked')
    const response = await issueCustomerSessionRedirect({ request, userId,
      returnPath: flow.returnPath, webOrigin: config.webOrigin, store: deps.store,
      now, randomToken: deps.randomToken, acquisitionEnv: env })
    response.headers.append('set-cookie', clearHostCookie(FLOW_COOKIE, true, 'Lax'))
    return response
  } catch (error) {
    if (error instanceof TelegramOidcError) {
      if (error.category === 'provider_unavailable') console.error(JSON.stringify({
        event:'auth_provider_failure',component:'authentication',provider:'telegram',operation:'callback',outcome:'failed',failure_category:'provider_unavailable',
      }))
      return json(
        { error: error.category === 'provider_unavailable' ? 'authentication_unavailable' : 'invalid_identity' },
        error.category === 'provider_unavailable' ? 503 : 401,
      )
    }
    if (error instanceof Error && error.message === 'customer_account_blocked') return new Response(null, {
      status: 303, headers: { location: `${config.webOrigin}/auth/identity/blocked`, 'cache-control': 'no-store' },
    })
    console.error('Customer identity resolution failed.', { error_category: 'identity_conflict_or_storage' })
    return new Response(null, { status: 303, headers: { location: `${config.webOrigin}/auth/identity/conflict`,
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
  }
}

export async function createCustomerWebHandoff(
  userId: number,
  env: CustomerAuthEnv,
  returnPath = '/app',
  overrides?: Partial<AuthDependencies>,
): Promise<string> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('Customer is invalid.')
  const webOrigin = requireCustomerWebOrigin(env)
  const deps = dependencies(env, overrides)
  const now = deps.now()
  const token = deps.randomToken()
  await deps.store.createHandoff({
    userId,
    tokenHash: await sha256Base64Url(token),
    returnPath: safeInternalReturnPath(returnPath),
    createdAt: now,
    expiresAt: new Date(now.getTime() + HANDOFF_SECONDS * 1000),
  })
  return `${webOrigin}/auth/handoff/${token}`
}

export async function consumeCustomerWebHandoff(
  request: Request,
  token: string,
  env: CustomerAuthEnv,
  overrides?: Partial<AuthDependencies>,
): Promise<Response> {
  let webOrigin: string
  try { webOrigin = requireCustomerWebOrigin(env) } catch { return configurationError() }
  if (!configuredRequestOrigin(request, webOrigin)
    || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
    return json({ error: 'invalid_handoff' }, 400)
  }
  const deps = dependencies(env, overrides)
  const now = deps.now()
  try {
    const handoff = await deps.store.claimHandoff(await sha256Base64Url(token), now)
    if (!handoff) return json({ error: 'invalid_or_expired_handoff' }, 400)
    const existingSession = cookieValue(request, SESSION_COOKIE)
    if (existingSession) await deps.store.revokeSession(await sha256Base64Url(existingSession), now)
    const sessionToken = deps.randomToken()
    const csrfToken = deps.randomToken()
    await deps.store.createSession({
      userId: handoff.userId,
      tokenHash: await sha256Base64Url(sessionToken),
      csrfHash: await sha256Base64Url(csrfToken),
      createdAt: now,
      expiresAt: new Date(now.getTime() + SESSION_SECONDS * 1000),
    })
    const headers = new Headers({
      location: `${webOrigin}${safeInternalReturnPath(handoff.returnPath)}`,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
    })
    headers.append('set-cookie', hostCookie(SESSION_COOKIE, sessionToken, SESSION_SECONDS, true, 'Lax'))
    headers.append('set-cookie', hostCookie(CSRF_COOKIE, csrfToken, SESSION_SECONDS, false, 'Strict'))
    try {
      const acquisitionCookie = await bindWebAcquisitionFromRequest(request, handoff.userId, env)
      if (acquisitionCookie) headers.append('set-cookie', acquisitionCookie)
    } catch {
      console.warn('Acquisition handoff binding failed.', { error_category: 'acquisition_storage' })
    }
    return new Response(null, { status: 303, headers })
  } catch {
    console.error('Customer handoff failed.', { error_category: 'handoff_storage' })
    return configurationError()
  }
}

async function currentSession(
  request: Request,
  store: CustomerAuthStore,
  now: Date,
): Promise<{ tokenHash: string; userId: number; locale: CustomerLocale; csrfHash: string; destinationCountryCode: string; destinationCountryConfirmed: boolean } | null> {
  const token = cookieValue(request, SESSION_COOKIE)
  if (!token) return null
  const tokenHash = await sha256Base64Url(token)
  const session = await store.getSession(tokenHash, now)
  return session ? {
    tokenHash,
    userId: session.userId,
    locale: session.locale,
    destinationCountryCode: session.destinationCountryCode,
    destinationCountryConfirmed: session.destinationCountryConfirmed,
    csrfHash: session.csrfHash,
  } : null
}

export type CustomerSessionContext = {
  userId: number
  locale: CustomerLocale
  destinationCountryCode: string
  destinationCountryConfirmed: boolean
}

export type CustomerSessionResolution =
  | { ok: true; session: CustomerSessionContext }
  | { ok: false; error: 'authentication_unavailable' | 'invalid_origin' | 'unauthenticated' }

export type CustomerMutationResolution = CustomerSessionResolution

/**
 * Resolves browser authority exclusively from the server-side session cookie.
 * Customer HTTP readers use this boundary instead of accepting any browser-
 * supplied customer or Telegram identifier.
 */
export async function resolveCustomerSession(
  request: Request,
  env: CustomerAuthEnv,
  overrides?: Partial<AuthDependencies>,
): Promise<CustomerSessionResolution> {
  let webOrigin: string
  try {
    webOrigin = requireCustomerWebOrigin(env)
  } catch {
    return { ok: false, error: 'authentication_unavailable' }
  }
  if (!configuredRequestOrigin(request, webOrigin)) {
    return { ok: false, error: 'invalid_origin' }
  }
  const deps = dependencies(env, overrides)
  try {
    const session = await currentSession(request, deps.store, deps.now())
    return session
      ? { ok: true, session: { userId: session.userId, locale: session.locale, destinationCountryCode: session.destinationCountryCode, destinationCountryConfirmed: session.destinationCountryConfirmed } }
      : { ok: false, error: 'unauthenticated' }
  } catch {
    return { ok: false, error: 'authentication_unavailable' }
  }
}

export async function resolveCustomerMutation(
  request: Request,
  env: CustomerAuthEnv,
  overrides?: Partial<AuthDependencies>,
): Promise<CustomerMutationResolution | { ok: false; error: 'invalid_csrf' | 'invalid_request' }> {
  let webOrigin: string
  try { webOrigin = requireCustomerWebOrigin(env) } catch {
    return { ok: false, error: 'authentication_unavailable' }
  }
  if (!configuredRequestOrigin(request, webOrigin) || request.headers.get('origin') !== webOrigin) {
    return { ok: false, error: 'invalid_origin' }
  }
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return { ok: false, error: 'invalid_request' }
  }
  const csrfCookie = cookieValue(request, CSRF_COOKIE)
  const csrfHeader = request.headers.get('x-csrf-token')
  if (!csrfCookie || !csrfHeader || !/^[A-Za-z0-9_-]{43,128}$/.test(csrfHeader)
    || !timingSafeEqualText(csrfCookie, csrfHeader)) {
    return { ok: false, error: 'invalid_csrf' }
  }
  const deps = dependencies(env, overrides)
  try {
    const session = await currentSession(request, deps.store, deps.now())
    if (!session || !timingSafeEqualText(await sha256Base64Url(csrfHeader), session.csrfHash)) {
      return { ok: false, error: 'unauthenticated' }
    }
    return { ok: true, session: { userId: session.userId, locale: session.locale, destinationCountryCode: session.destinationCountryCode, destinationCountryConfirmed: session.destinationCountryConfirmed } }
  } catch {
    return { ok: false, error: 'authentication_unavailable' }
  }
}

export async function getCustomerSession(
  request: Request,
  env: CustomerAuthEnv,
  overrides?: Partial<AuthDependencies>,
  includeUnreadCount = false,
): Promise<Response> {
  const resolution = await resolveCustomerSession(request, env, overrides)
  if (resolution.ok) {
    const limitEnv = env as CustomerAuthEnv & PhaseARateLimitEnv
    const limited = await applyApplicationRateLimit({
      category: 'customer_read',
      subject: String(resolution.session.userId),
      burst: limitEnv.CUSTOMER_READ_BURST_LIMITER,
      minute: limitEnv.CUSTOMER_READ_MINUTE_LIMITER,
    })
    if (limited !== 'allowed') return applicationRateLimitResponse(limited)
    const unreadNotificationCount=includeUnreadCount
      ?await (await import('../notifications/read-state')).countCustomerUnreadNotifications(resolution.session.userId,env)
      :undefined
    return json({
      authenticated: true,
      // Non-authorizing, domain-separated browser partition. Never accepted as a credential.
      cacheScope: await sha256Base64Url(`cashly-browser-cache-v1:${resolution.session.userId}:${cookieValue(request, SESSION_COOKIE)}`),
      locale: resolution.session.locale,
      destinationCountryCode: resolution.session.destinationCountryCode,
      destinationCountryConfirmed: resolution.session.destinationCountryConfirmed,
      ...(includeUnreadCount?{unreadNotificationCount}:{}),
    }, 200)
  }
  if (resolution.error === 'invalid_origin') return json({ error: resolution.error }, 403)
  if (resolution.error === 'unauthenticated') return json({ error: resolution.error }, 401)
  return configurationError()
}

export async function logoutCustomerSession(
  request: Request,
  env: CustomerAuthEnv,
  overrides?: Partial<AuthDependencies>,
): Promise<Response> {
  let webOrigin: string
  try {
    webOrigin = requireCustomerWebOrigin(env)
  } catch {
    return configurationError()
  }
  if (!configuredRequestOrigin(request, webOrigin)
    || request.headers.get('origin') !== webOrigin) {
    return json({ error: 'invalid_origin' }, 403)
  }
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return json({ error: 'invalid_request' }, 415)
  }
  const csrfCookie = cookieValue(request, CSRF_COOKIE)
  const csrfHeader = request.headers.get('x-csrf-token')
  if (!csrfCookie || !csrfHeader || !/^[A-Za-z0-9_-]{43,128}$/.test(csrfHeader)
    || !timingSafeEqualText(csrfCookie, csrfHeader)) {
    return json({ error: 'invalid_csrf' }, 403)
  }
  const deps = dependencies(env, overrides)
  const now = deps.now()
  try {
    const session = await currentSession(request, deps.store, now)
    if (!session || !timingSafeEqualText(await sha256Base64Url(csrfHeader), session.csrfHash)) {
      return json({ error: 'unauthenticated' }, 401)
    }
    const limitEnv = env as CustomerAuthEnv & PhaseARateLimitEnv
    const limited = await applyApplicationRateLimit({
      category: 'logout',
      subject: String(session.userId),
      minute: limitEnv.LOGOUT_MINUTE_LIMITER,
    })
    if (limited !== 'allowed') return applicationRateLimitResponse(limited)
    await deps.store.revokeSession(session.tokenHash, now)
    const headers = new Headers({
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    headers.append('set-cookie', clearHostCookie(SESSION_COOKIE, true, 'Lax'))
    headers.append('set-cookie', clearHostCookie(CSRF_COOKIE, false, 'Strict'))
    headers.append('set-cookie', clearAcquisitionCookie())
    return new Response(null, { status: 204, headers })
  } catch {
    return configurationError()
  }
}

export const customerAuthCookieNames = {
  flow: FLOW_COOKIE,
  session: SESSION_COOKIE,
  csrf: CSRF_COOKIE,
} as const

export type { AuthDependencies }
