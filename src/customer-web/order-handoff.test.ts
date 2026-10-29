import { Buffer } from 'node:buffer'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), claim: vi.fn(), limit: vi.fn(), verify: vi.fn() }))
vi.mock('../auth/http', async importOriginal => ({ ...(await importOriginal<typeof import('../auth/http')>()),
  resolveCustomerMutation: mocks.auth }))
vi.mock('./actions-http', () => ({ postCustomerOrderClaim: mocks.claim }))
vi.mock('../abuse/rate-limit', () => ({ applyApplicationRateLimit: mocks.limit,
  applicationRateLimitResponse: () => Response.json({ error: 'rate_limited' }, { status: 429 }) }))
vi.mock('./turnstile', () => ({ verifyPublicTurnstile: mocks.verify }))

import { postCustomerPendingOrderResume, postPublicPendingOrder } from './order-handoff'

const origin = 'https://cash-ly.com'
const env = { CASHLY_WEB_ORIGIN: origin, GOOGLE_OIDC_CLIENT_SECRET: 'local-test-secret-not-for-production-0123456789',
  ORDER_CLAIM_BURST_LIMITER: {}, ORDER_CLAIM_MINUTE_LIMITER: {} } as never
const orderId = '90071992547409931234'
function publicRequest(value: unknown = orderId): Request {
  return new Request(`${origin}/api/public/order-handoff`, { method: 'POST', headers: {
    origin, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.20',
  }, body: JSON.stringify({ orderId: value, turnstileToken: 'fresh-test-token' }) })
}
function resumeRequest(cookie: string): Request {
  return new Request(`${origin}/api/customer/order-handoff/resume`, { method: 'POST', headers: {
    origin, 'content-type': 'application/json', cookie, 'x-csrf-token': 'a'.repeat(43),
  }, body: '{}' })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.limit.mockResolvedValue('allowed')
  mocks.verify.mockResolvedValue(true)
  mocks.auth.mockResolvedValue({ ok: true, session: { userId: 71, destinationCountryConfirmed: true } })
  mocks.claim.mockResolvedValue(Response.json({ claimCreated: true, claimStatus: 'awaiting_order' }, { status: 201 }))
})

describe('anonymous Order ID handoff', () => {
  it('validates without creating a claim and stores only an encrypted HttpOnly short-lived cookie', async () => {
    const invalid = await postPublicPendingOrder(publicRequest('123'), env)
    expect(invalid.status).toBe(422)
    expect(mocks.claim).not.toHaveBeenCalled()
    const accepted = await postPublicPendingOrder(publicRequest(), env, 1_800_000_000_000)
    expect(accepted.status).toBe(202)
    const cookie = accepted.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Max-Age=900')
    expect(cookie).not.toContain(orderId)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('accepts a bounded full-length Turnstile token without rejecting the handoff body', async () => {
    const accepted = await postPublicPendingOrder(new Request(`${origin}/api/public/order-handoff`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ orderId, turnstileToken: 'x'.repeat(2048) }),
    }), env)
    expect(accepted.status).toBe(202)
    expect(mocks.verify).toHaveBeenCalledOnce()
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('resumes with the authenticated boundary, correct account authority, and clears the cookie', async () => {
    const accepted = await postPublicPendingOrder(publicRequest(), env, 1_800_000_000_000)
    const cookie = (accepted.headers.get('set-cookie') ?? '').split(';')[0]
    const result = await postCustomerPendingOrderResume(resumeRequest(cookie), env, 1_800_000_000_100)
    expect(result.status).toBe(201)
    expect(result.headers.get('set-cookie')).toContain('Max-Age=0')
    const claimRequest = mocks.claim.mock.calls[0]?.[0] as Request
    expect(claimRequest.url).toBe(`${origin}/api/customer/orders`)
    expect(await claimRequest.json()).toEqual({ orderId })
    expect(claimRequest.headers.get('x-csrf-token')).toBe('a'.repeat(43))
    expect(mocks.auth).toHaveBeenCalledOnce()
    expect((await postCustomerPendingOrderResume(resumeRequest(''), env)).status).toBe(204)
    expect(mocks.claim).toHaveBeenCalledOnce()
  })

  it('blocks unauthenticated and market-unconfirmed attempts before a claim', async () => {
    const accepted = await postPublicPendingOrder(publicRequest(), env)
    const cookie = (accepted.headers.get('set-cookie') ?? '').split(';')[0]
    mocks.auth.mockResolvedValueOnce({ ok: false, error: 'unauthenticated' })
    expect((await postCustomerPendingOrderResume(resumeRequest(cookie), env)).status).toBe(401)
    mocks.auth.mockResolvedValueOnce({ ok: true, session: { userId: 71, destinationCountryConfirmed: false } })
    expect((await postCustomerPendingOrderResume(resumeRequest(cookie), env)).status).toBe(409)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('rejects tampering and expiry, without calling the financial claim path', async () => {
    const now = 1_800_000_000_000
    const accepted = await postPublicPendingOrder(publicRequest(), env, now)
    const cookie = (accepted.headers.get('set-cookie') ?? '').split(';')[0]
    const [cookieName, token] = cookie.split('=')
    const originalBytes = Buffer.from(token, 'base64url')
    // The token is IV || AES-GCM ciphertext || tag. Mutate decoded bytes so
    // unused bits in the final Base64URL character cannot preserve the token.
    for (const index of [12, originalBytes.length - 1]) {
      const alteredBytes = Buffer.from(originalBytes)
      alteredBytes[index] ^= 1
      expect(alteredBytes.equals(originalBytes)).toBe(false)
      const altered = `${cookieName}=${alteredBytes.toString('base64url')}`
      expect((await postCustomerPendingOrderResume(resumeRequest(altered), env, now + 1000)).status).toBe(410)
    }
    expect((await postCustomerPendingOrderResume(resumeRequest(cookie), env, now + 901_000)).status).toBe(410)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('retains the handoff on transient claim failure and clears it for an idempotent existing claim', async () => {
    const accepted = await postPublicPendingOrder(publicRequest(), env)
    const cookie = (accepted.headers.get('set-cookie') ?? '').split(';')[0]
    mocks.claim.mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }))
    const failure = await postCustomerPendingOrderResume(resumeRequest(cookie), env)
    expect(failure.status).toBe(503)
    expect(failure.headers.get('set-cookie')).toBeNull()
    mocks.claim.mockResolvedValueOnce(Response.json({ claimCreated: false }, { status: 200 }))
    const existing = await postCustomerPendingOrderResume(resumeRequest(cookie), env)
    expect(existing.status).toBe(200)
    expect(existing.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('rejects cross-origin submission and abusive bursts', async () => {
    const cross = new Request(`${origin}/api/public/order-handoff`, { method: 'POST', headers: {
      origin: 'https://evil.example', 'content-type': 'application/json',
    }, body: JSON.stringify({ orderId, turnstileToken: 'fresh-test-token' }) })
    expect((await postPublicPendingOrder(cross, env)).status).toBe(403)
    mocks.limit.mockResolvedValueOnce('rate_limited')
    expect((await postPublicPendingOrder(publicRequest(), env)).status).toBe(429)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('does not create a pending handoff when verification is absent or fails', async () => {
    expect((await postPublicPendingOrder(new Request(`${origin}/api/public/order-handoff`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ orderId }),
    }), env)).status).toBe(403)
    mocks.verify.mockResolvedValueOnce(false)
    const response = await postPublicPendingOrder(publicRequest(), env)
    expect(response.status).toBe(403)
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
})
