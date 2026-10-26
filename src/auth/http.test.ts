import { beforeEach, describe, expect, it } from 'vitest'
import type { CustomerAuthEnv } from './config'
import { sha256Base64Url } from './crypto'
import {
  completeTelegramWebLogin,
  consumeCustomerWebHandoff,
  createCustomerWebHandoff,
  customerAuthCookieNames,
  getCustomerSession,
  logoutCustomerSession,
  resolveCustomerSession,
  resolveCustomerMutation,
  startTelegramWebLogin,
  type AuthDependencies,
} from './http'
import type { CustomerAuthStore, CustomerSessionRecord, OidcFlowRecord } from './store'
import type { CustomerIdentityStore } from './identity-store'
import { FEATURE_CONTROL_IDS } from '../feature-controls/registry'
import { resetFeatureControlCacheForTest } from '../feature-controls/service'

const origin = 'https://cashly.example'
const now = new Date('2026-10-03T20:00:00Z')
const allow = { limit: async () => ({ success: true }) }
const featureSnapshot={loadedAt:Date.now(),controls:Object.fromEntries(FEATURE_CONTROL_IDS.map((featureId,index)=>[featureId,{
  featureId,enabled:true,version:index+1,effectiveAt:'2026-10-10T00:00:00.000Z',disabledUntil:null,
}]))}
const env = {
  DATABASE_URL: 'unused',
  CASHLY_WEB_ORIGIN: origin,
  TELEGRAM_OIDC_CLIENT_ID: '123456789',
  TELEGRAM_OIDC_CLIENT_SECRET: 'test-client-secret-value',
  TELEGRAM_OIDC_CALLBACK_URL: `${origin}/auth/telegram/callback`,
  CUSTOMER_READ_BURST_LIMITER: allow, CUSTOMER_READ_MINUTE_LIMITER: allow,
  LOGOUT_MINUTE_LIMITER: allow,
  FEATURE_CONTROL_COORDINATOR:{getByName:()=>({getSnapshot:async()=>({snapshot:featureSnapshot,source:'authoritative'})})},
} as CustomerAuthEnv

class FakeStore implements CustomerAuthStore {
  flow: (OidcFlowRecord & { stateHash: string; verifierHash: string; consumed: boolean }) | null = null
  sessions = new Map<string, CustomerSessionRecord>()
  resolutions: number[] = []
  revoked: string[] = []
  handoffs = new Map<string, { userId: number; returnPath: string; expiresAt: Date; consumed: boolean }>()
  conflict = false
  async cleanupExpired() {}
  async createFlow(input: Parameters<CustomerAuthStore['createFlow']>[0]) {
    this.flow = {
      stateHash: input.stateHash,
      verifierHash: input.verifierHash,
      nonceHash: input.nonceHash,
      returnPath: input.returnPath,
      createdAt: input.createdAt,
      provider: input.provider ?? 'telegram',
      purpose: input.purpose ?? 'login',
      targetUserId: input.targetUserId ?? null,
      pendingIdentityId: input.pendingIdentityId ?? null,
      consumed: false,
    }
  }
  async claimFlow(stateHash: string, verifierHash: string): Promise<OidcFlowRecord | null> {
    if (!this.flow || this.flow.consumed || this.flow.stateHash !== stateHash
      || this.flow.verifierHash !== verifierHash) return null
    this.flow.consumed = true
    return this.flow
  }
  async resolveTelegramIdentity() {
    if (this.conflict) throw new Error('conflict')
    this.resolutions.push(7)
    return { userId: 7, resolution: 'existing' as const }
  }
  async createSession(input: Parameters<CustomerAuthStore['createSession']>[0]) {
    this.sessions.set(input.tokenHash, {
      userId: input.userId,
      locale: 'ar',
      destinationCountryCode: 'DZ',
      destinationCountryConfirmed: true,
      csrfHash: input.csrfHash,
      expiresAt: input.expiresAt,
    })
  }
  async getSession(tokenHash: string, at: Date) {
    const session = this.sessions.get(tokenHash)
    return session && session.expiresAt > at ? session : null
  }
  async revokeSession(tokenHash: string) {
    this.revoked.push(tokenHash)
    this.sessions.delete(tokenHash)
  }
  async createHandoff(input: Parameters<CustomerAuthStore['createHandoff']>[0]) {
    this.handoffs.set(input.tokenHash, { userId: input.userId, returnPath: input.returnPath, expiresAt: input.expiresAt, consumed: false })
  }
  async claimHandoff(tokenHash: string, at: Date) {
    const handoff = this.handoffs.get(tokenHash)
    if (!handoff || handoff.consumed || handoff.expiresAt <= at) return null
    handoff.consumed = true
    return { userId: handoff.userId, returnPath: handoff.returnPath }
  }
}

const state = 's'.repeat(43)
const verifier = 'v'.repeat(43)
const nonce = 'n'.repeat(43)
const sessionToken = 't'.repeat(43)
const csrfToken = 'c'.repeat(43)

function cookie(response: Response, name: string): string | null {
  const value = response.headers.get('set-cookie') ?? ''
  const match = new RegExp(`${name}=([^;,]*)`).exec(value)
  return match?.[1] ?? null
}

describe('customer web authentication HTTP foundation', () => {
  let store: FakeStore
  let tokens: string[]
  let deps: Partial<AuthDependencies>
  beforeEach(() => {
    store = new FakeStore()
    ;(env as CustomerAuthEnv & Record<string, unknown>).LOGOUT_MINUTE_LIMITER = allow
    tokens = [state, verifier, nonce, sessionToken, csrfToken]
    deps = {
      store,
      now: () => now,
      randomToken: () => tokens.shift()!,
      exchangeCode: async () => 'verified-id-token',
      verifyToken: async () => ({
        subject: 'telegram-subject', telegramUserId: '123456789', username: 'cashly',
      }),
    }
    for(const control of Object.values(featureSnapshot.controls) as Array<{enabled:boolean;disabledUntil:string|null}>){control.enabled=true;control.disabledUntil=null}
    resetFeatureControlCacheForTest()
  })

  async function start(returnTo = '/account') {
    return startTelegramWebLogin(
      new Request(`${origin}/auth/telegram/start?return_to=${encodeURIComponent(returnTo)}`),
      env,
      deps,
    )
  }

  async function callback(flowCookie = verifier, callbackState = state, extraCookie = '') {
    return completeTelegramWebLogin(new Request(
      `${origin}/auth/telegram/callback?code=one-time-code&state=${callbackState}`,
      { headers: { cookie: `${customerAuthCookieNames.flow}=${flowCookie}${extraCookie}` } },
    ), env, deps)
  }

  it('creates a bound PKCE flow and accepts only internal return paths', async () => {
    const response = await start('https://attacker.invalid/steal')
    expect(response.status).toBe(302)
    expect(cookie(response, customerAuthCookieNames.flow)).toBe(verifier)
    expect(response.headers.get('set-cookie')).toContain('HttpOnly')
    expect(response.headers.get('set-cookie')).toContain('Secure')
    expect(store.flow?.returnPath).toBe('/')
    const authorization = new URL(response.headers.get('location')!)
    expect(authorization.searchParams.get('scope')).toBe('openid profile')
  })

  it('blocks Telegram Website sign-in starts without disabling callbacks or bot infrastructure', async () => {
    featureSnapshot.controls.TELEGRAM_SIGN_IN.enabled=false
    const response=await start()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({error:'feature_temporarily_unavailable'})
    expect(store.flow).toBeNull()
  })

  it('creates hash-only one-time handoffs and rejects replay', async () => {
    tokens = [sessionToken]
    const link = await createCustomerWebHandoff(7, env, '/app/orders', deps)
    expect(link).toBe(`${origin}/auth/handoff/${sessionToken}`)
    expect([...store.handoffs.keys()]).toEqual([await sha256Base64Url(sessionToken)])
    expect(JSON.stringify([...store.handoffs.entries()])).not.toContain(sessionToken)

    tokens = ['u'.repeat(43), 'x'.repeat(43)]
    const first = await consumeCustomerWebHandoff(
      new Request(link), sessionToken, env, deps,
    )
    expect(first.status).toBe(303)
    expect(first.headers.get('location')).toBe(`${origin}/app/orders`)
    expect(first.headers.get('set-cookie')).toContain(customerAuthCookieNames.session)
    const replay = await consumeCustomerWebHandoff(new Request(link), sessionToken, env, deps)
    expect(replay.status).toBe(400)
  })

  it('expires handoffs quickly and normalizes unsafe return paths', async () => {
    tokens = [sessionToken]
    const link = await createCustomerWebHandoff(7, env, 'https://attacker.invalid/steal', deps)
    const stored = store.handoffs.get(await sha256Base64Url(sessionToken))!
    expect(stored.returnPath).toBe('/')
    expect(stored.expiresAt.getTime() - now.getTime()).toBe(3 * 60 * 1000)
    stored.expiresAt = now
    tokens = ['u'.repeat(43), 'x'.repeat(43)]
    const expired = await consumeCustomerWebHandoff(new Request(link), sessionToken, env, deps)
    expect(expired.status).toBe(400)
    expect(store.sessions.size).toBe(0)
  })

  it('requires exact origin, JSON, session and matching double-submit CSRF for mutations', async () => {
    const tokenHash = await sha256Base64Url(sessionToken)
    store.sessions.set(tokenHash, {
      userId: 7, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true, csrfHash: await sha256Base64Url(csrfToken),
      expiresAt: new Date(now.getTime() + 60_000),
    })
    const valid = await resolveCustomerMutation(new Request(`${origin}/api/customer/locale`, {
      method: 'POST', headers: {
        origin, 'content-type': 'application/json',
        cookie: `${customerAuthCookieNames.session}=${sessionToken}; ${customerAuthCookieNames.csrf}=${csrfToken}`,
        'x-csrf-token': csrfToken,
      }, body: '{}',
    }), env, deps)
    expect(valid).toEqual({ ok: true, session: { userId: 7, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true } })
    const badOrigin = await resolveCustomerMutation(new Request(`${origin}/api/customer/locale`, {
      method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}',
    }), env, deps)
    expect(badOrigin).toEqual({ ok: false, error: 'invalid_origin' })
  })

  it('rejects a callback URL outside the configured website origin', async () => {
    const response = await startTelegramWebLogin(
      new Request(`${origin}/auth/telegram/start`),
      { ...env, TELEGRAM_OIDC_CALLBACK_URL: 'https://attacker.invalid/auth/telegram/callback' },
      deps,
    )
    expect(response.status).toBe(503)
    expect(store.flow).toBeNull()
  })

  it('logs an existing identity into the same user, rotates a prior session, and exposes safe /api/me data', async () => {
    await start()
    const oldToken = 'o'.repeat(43)
    store.sessions.set(await sha256Base64Url(oldToken), {
      userId: 7, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true, csrfHash: await sha256Base64Url('x'.repeat(43)),
      expiresAt: new Date(now.getTime() + 60_000),
    })
    const response = await callback(verifier, state, `; ${customerAuthCookieNames.session}=${oldToken}`)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${origin}/account`)
    expect(store.resolutions).toEqual([7])
    expect(store.revoked).toContain(await sha256Base64Url(oldToken))
    expect(cookie(response, customerAuthCookieNames.session)).toBe(sessionToken)
    const sessionCookies = response.headers.get('set-cookie') ?? ''
    expect(sessionCookies).toContain('HttpOnly')
    expect(sessionCookies).toContain('Secure')
    expect(sessionCookies).toContain('SameSite=Lax')
    expect(sessionCookies).toContain('SameSite=Strict')
    expect(sessionCookies).not.toContain('telegram-subject')

    const me = await getCustomerSession(new Request(`${origin}/api/me`, {
      headers: { cookie: `${customerAuthCookieNames.session}=${sessionToken}` },
    }), env, deps)
    expect(me.status).toBe(200)
    const body = await me.json() as { cacheScope: string }
    expect(body).toEqual({ authenticated: true, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true,
      cacheScope: await sha256Base64Url(`cashly-browser-cache-v1:7:${sessionToken}`) })
    expect(JSON.stringify(body)).not.toContain(sessionToken)
    expect(body.cacheScope).not.toBe(await sha256Base64Url(sessionToken))
    const forged = await getCustomerSession(new Request(`${origin}/api/me`, {
      headers: { cookie: `${customerAuthCookieNames.session}=${body.cacheScope}` },
    }), env, deps)
    expect(forged.status).toBe(401)
  })

  it('changes browser scope across sessions and owners without changing authorization', async () => {
    const read = async (token: string, userId: number) => {
      store.sessions.set(await sha256Base64Url(token), {
        userId, locale: 'en', destinationCountryCode: 'DZ', destinationCountryConfirmed: true,
        csrfHash: await sha256Base64Url(csrfToken), expiresAt: new Date(now.getTime() + 60_000),
      })
      const result = await getCustomerSession(new Request(`${origin}/api/me`, {
        headers: { cookie: `${customerAuthCookieNames.session}=${token}` },
      }), env, deps)
      return (await result.json() as { cacheScope: string }).cacheScope
    }
    const a = await read(sessionToken, 7)
    expect(await read(sessionToken, 7)).toBe(a)
    expect(await read('n'.repeat(43), 7)).not.toBe(a)
    expect(await read(sessionToken, 8)).not.toBe(a)
  })

  it('rejects callback replay, invalid state and invalid PKCE binding', async () => {
    await start()
    expect((await callback()).status).toBe(303)
    expect((await callback()).status).toBe(400)

    store = new FakeStore()
    tokens = [state, verifier, nonce]
    deps.store = store
    deps.randomToken = () => tokens.shift()!
    await start()
    expect((await callback(verifier, 'a'.repeat(43))).status).toBe(400)
    expect((await callback('z'.repeat(43), state)).status).toBe(400)
  })

  it('rejects a malformed callback before any identity or session is created', async () => {
    await start()
    const response = await completeTelegramWebLogin(new Request(
      `${origin}/auth/telegram/callback?state=${state}`,
      { headers: { cookie: `${customerAuthCookieNames.flow}=${verifier}` } },
    ), env, deps)
    expect(response.status).toBe(400)
    expect(store.resolutions).toEqual([])
    expect(store.sessions.size).toBe(0)
  })

  it('fails closed on conflicting identity resolution', async () => {
    await start()
    store.conflict = true
    const conflict = await callback()
    expect(conflict.status).toBe(303)
    expect(conflict.headers.get('location')).toBe(`${origin}/auth/identity/conflict`)
    expect(store.sessions.size).toBe(0)
  })
  it('shows the blocked-account path without issuing a Telegram session',async()=>{
    await start()
    store.resolveTelegramIdentity=async()=>{throw new Error('customer_account_blocked')}
    const blocked=await callback()
    expect(blocked.headers.get('location')).toBe(`${origin}/auth/identity/blocked`)
    expect(store.sessions.size).toBe(0)
  })

  it('keeps an unknown Telegram OIDC identity pending until the customer chooses', async () => {
    let pendingCreated = false
    const identityStore: CustomerIdentityStore = {
      async resolveIdentity() { return null }, async connectedProviders() { return [] },
      async attachIdentity() { return 'linked' },
      async createPending(input) {
        pendingCreated = true
        expect(input.identity).toMatchObject({ provider: 'telegram', subject: 'telegram-subject', providerUserId: '123456789' })
        return '44'
      },
      async getPending() { return null }, async startPendingLink() { return null },
      async createPendingCustomer() { throw new Error('not selected') },
      async linkPendingToVerified() { throw new Error('not linking') },
    }
    deps.identityStore = identityStore
    await start('/app?locale=fr')
    const response = await callback()
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${origin}/auth/identity/telegram-decision`)
    expect(pendingCreated).toBe(true)
    expect(store.sessions.size).toBe(0)
  })

  it('rejects tampered and expired sessions', async () => {
    const tokenHash = await sha256Base64Url(sessionToken)
    store.sessions.set(tokenHash, {
      userId: 7, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true, csrfHash: await sha256Base64Url(csrfToken),
      expiresAt: new Date(now.getTime() - 1),
    })
    const expired = await getCustomerSession(new Request(`${origin}/api/me`, {
      headers: { cookie: `${customerAuthCookieNames.session}=${sessionToken}` },
    }), env, deps)
    expect(expired.status).toBe(401)
    const tampered = await getCustomerSession(new Request(`${origin}/api/me`, {
      headers: { cookie: `${customerAuthCookieNames.session}=${'x'.repeat(43)}` },
    }), env, deps)
    expect(tampered.status).toBe(401)
  })

  it('resolves internal customer authority from the server-side session only', async () => {
    const tokenHash = await sha256Base64Url(sessionToken)
    store.sessions.set(tokenHash, {
      userId: 71, locale: 'fr', destinationCountryCode: 'DZ', destinationCountryConfirmed: true, csrfHash: await sha256Base64Url(csrfToken),
      expiresAt: new Date(now.getTime() + 60_000),
    })
    const resolution = await resolveCustomerSession(new Request(`${origin}/api/customer/dashboard`, {
      headers: { cookie: `${customerAuthCookieNames.session}=${sessionToken}` },
    }), env, deps)
    expect(resolution).toEqual({ ok: true, session: { userId: 71, locale: 'fr', destinationCountryCode: 'DZ', destinationCountryConfirmed: true } })
  })

  it('requires strict Origin, JSON and double-submit CSRF before logout', async () => {
    const tokenHash = await sha256Base64Url(sessionToken)
    store.sessions.set(tokenHash, {
      userId: 7, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true, csrfHash: await sha256Base64Url(csrfToken),
      expiresAt: new Date(now.getTime() + 60_000),
    })
    const headers = {
      origin,
      'content-type': 'application/json',
      'x-csrf-token': csrfToken,
      cookie: `${customerAuthCookieNames.session}=${sessionToken}; ${customerAuthCookieNames.csrf}=${csrfToken}`,
    }
    const wrongOrigin = await logoutCustomerSession(new Request(`${origin}/auth/logout`, {
      method: 'POST', headers: { ...headers, origin: 'https://attacker.invalid' }, body: '{}',
    }), env, deps)
    expect(wrongOrigin.status).toBe(403)
    const logout = await logoutCustomerSession(new Request(`${origin}/auth/logout`, {
      method: 'POST', headers, body: '{}',
    }), env, deps)
    expect(logout.status).toBe(204)
    expect(store.revoked).toContain(tokenHash)
  })

  it('rate-limits logout before session revocation', async () => {
    const tokenHash = await sha256Base64Url(sessionToken)
    store.sessions.set(tokenHash, {
      userId: 7, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true,
      csrfHash: await sha256Base64Url(csrfToken), expiresAt: new Date(now.getTime() + 60_000),
    })
    ;(env as CustomerAuthEnv & Record<string, unknown>).LOGOUT_MINUTE_LIMITER = { limit: async () => ({ success: false }) }
    const response = await logoutCustomerSession(new Request(`${origin}/auth/logout`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-csrf-token': csrfToken,
        cookie: `${customerAuthCookieNames.session}=${sessionToken}; ${customerAuthCookieNames.csrf}=${csrfToken}` }, body: '{}',
    }), env, deps)
    expect(response.status).toBe(429)
    expect(store.revoked).not.toContain(tokenHash)
    expect(store.sessions.has(tokenHash)).toBe(true)
  })
})
