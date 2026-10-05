import type { CustomerLocale } from '../i18n/customer'
import { requireCustomerAuthConfig, requireCustomerWebOrigin, safeInternalReturnPath, type CustomerAuthEnv } from './config'
import {
  createOpaqueToken,
  createPkceChallenge,
  sha256Base64Url,
  timingSafeEqualText,
} from './crypto'
import { createCustomerAuthStore, type CustomerAuthStore } from './store'
import {
  buildTelegramAuthorizationUrl,
  exchangeTelegramAuthorizationCode,
  TelegramOidcError,
  verifyTelegramIdToken,
  type VerifiedTelegramIdentity,
} from './telegram-oidc'

const FLOW_COOKIE = '__Host-cashly_oidc'
const SESSION_COOKIE = '__Host-cashly_session'
const CSRF_COOKIE = '__Host-cashly_csrf'
const FLOW_SECONDS = 10 * 60
const SESSION_SECONDS = 30 * 24 * 60 * 60
const HANDOFF_SECONDS = 3 * 60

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
}

function dependencies(env: CustomerAuthEnv, overrides?: Partial<AuthDependencies>): AuthDependencies {
  return {
    store: overrides?.store ?? createCustomerAuthStore(env),
    now: overrides?.now ?? (() => new Date()),
    randomToken: overrides?.randomToken ?? (() => createOpaqueToken()),
    exchangeCode: overrides?.exchangeCode ?? exchangeTelegramAuthorizationCode,
    verifyToken: overrides?.verifyToken ?? verifyTelegramIdToken,
  }
}

function json(body: object, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  })
}

function configuredRequestOrigin(request: Request, expectedOrigin: string): boolean {
  try {
    return new URL(request.url).origin === expectedOrigin
  } catch {
    return false
  }
}

function cookieValue(request: Request, name: string): string | null {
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

function hostCookie(name: string, value: string, maxAge: number, httpOnly: boolean, sameSite: 'Lax' | 'Strict'): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; ${httpOnly ? 'HttpOnly; ' : ''}SameSite=${sameSite}`
}

function clearHostCookie(name: string, httpOnly: boolean, sameSite: 'Lax' | 'Strict'): string {
  return hostCookie(name, '', 0, httpOnly, sameSite)
}

function configurationError(): Response {
  return json({ error: 'authentication_unavailable' }, 503)
}

export async function startTelegramWebLogin(
  request: Request,
  env: CustomerAuthEnv,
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
  const now = (overrides?.now ?? (() => new Date()))()
  const deps = dependencies(env, overrides)
  const state = deps.randomToken()
  const verifier = deps.randomToken()
  const nonce = deps.randomToken()
  const url = new URL(request.url)
  const returnPath = safeInternalReturnPath(url.searchParams.get('return_to'))
  try {
    await deps.store.cleanupExpired(now)
    await deps.store.createFlow({
      stateHash: await sha256Base64Url(state),
      verifierHash: await sha256Base64Url(verifier),
      nonceHash: await sha256Base64Url(nonce),
      returnPath,
      createdAt: now,
      expiresAt: new Date(now.getTime() + FLOW_SECONDS * 1000),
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
  env: CustomerAuthEnv,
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

  try {
    const idToken = await deps.exchangeCode(config, code, verifier)
    const identity = await deps.verifyToken({
      idToken,
      clientId: config.clientId,
      expectedNonceHash: flow.nonceHash,
      flowCreatedAt: flow.createdAt,
      now,
    })
    const resolved = await deps.store.resolveTelegramIdentity(identity)
    const existingSession = cookieValue(request, SESSION_COOKIE)
    if (existingSession) {
      await deps.store.revokeSession(await sha256Base64Url(existingSession), now)
    }
    const sessionToken = deps.randomToken()
    const csrfToken = deps.randomToken()
    await deps.store.createSession({
      userId: resolved.userId,
      tokenHash: await sha256Base64Url(sessionToken),
      csrfHash: await sha256Base64Url(csrfToken),
      createdAt: now,
      expiresAt: new Date(now.getTime() + SESSION_SECONDS * 1000),
    })
    const headers = new Headers({
      location: `${config.webOrigin}${safeInternalReturnPath(flow.returnPath)}`,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    headers.append('set-cookie', clearHostCookie(FLOW_COOKIE, true, 'Lax'))
    headers.append('set-cookie', hostCookie(SESSION_COOKIE, sessionToken, SESSION_SECONDS, true, 'Lax'))
    headers.append('set-cookie', hostCookie(CSRF_COOKIE, csrfToken, SESSION_SECONDS, false, 'Strict'))
    return new Response(null, { status: 303, headers })
  } catch (error) {
    if (error instanceof TelegramOidcError) {
      return json(
        { error: error.category === 'provider_unavailable' ? 'authentication_unavailable' : 'invalid_identity' },
        error.category === 'provider_unavailable' ? 503 : 401,
      )
    }
    console.error('Customer identity resolution failed.', { error_category: 'identity_conflict_or_storage' })
    return json({ error: 'identity_conflict' }, 409)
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
  let config: ReturnType<typeof requireCustomerAuthConfig>
  try {
    config = requireCustomerAuthConfig(env)
  } catch {
    return { ok: false, error: 'authentication_unavailable' }
  }
  if (!configuredRequestOrigin(request, config.webOrigin)) {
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
): Promise<Response> {
  const resolution = await resolveCustomerSession(request, env, overrides)
  if (resolution.ok) {
    return json({
      authenticated: true,
      locale: resolution.session.locale,
      destinationCountryCode: resolution.session.destinationCountryCode,
      destinationCountryConfirmed: resolution.session.destinationCountryConfirmed,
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
  let config: ReturnType<typeof requireCustomerAuthConfig>
  try {
    config = requireCustomerAuthConfig(env)
  } catch {
    return configurationError()
  }
  if (!configuredRequestOrigin(request, config.webOrigin)
    || request.headers.get('origin') !== config.webOrigin) {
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
    await deps.store.revokeSession(session.tokenHash, now)
    const headers = new Headers({
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    headers.append('set-cookie', clearHostCookie(SESSION_COOKIE, true, 'Lax'))
    headers.append('set-cookie', clearHostCookie(CSRF_COOKIE, false, 'Strict'))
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
