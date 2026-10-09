import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { applyPreSessionRateLimits, type PhaseBLiteRateLimitEnv } from './pre-session-rate-limit'
import worker from '../index'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {}, WorkerEntrypoint: class {} }))

type WorkerEnv = NonNullable<Parameters<typeof worker.fetch>[1]>

function limiter(success = true): RateLimit & { limit: ReturnType<typeof vi.fn> } {
  return { limit: vi.fn(async () => ({ success })) }
}

function phaseBLiteEnv(overrides: Partial<Record<keyof PhaseBLiteRateLimitEnv, RateLimit>> = {}) {
  const allow = () => limiter()
  return {
    AUTH_START_IP_LIMITER: allow(),
    SHOP_IP_LIMITER: allow(),
    ORDER_CLAIM_IP_LIMITER: allow(),
    FINANCIAL_IP_LIMITER: allow(),
    IDENTITY_DECISION_IP_LIMITER: allow(),
    CUSTOMER_MUTATION_IP_LIMITER: allow(),
    CUSTOMER_API_IP_LIMITER: allow(),
    ...overrides,
  } as PhaseBLiteRateLimitEnv
}

function request(path: string, method = 'GET', body?: string, ip = '203.0.113.9'): Request {
  const headers = new Headers({ 'cf-connecting-ip': ip })
  if (method === 'POST') {
    headers.set('origin', 'https://cash-ly.com')
    headers.set('content-type', 'application/json')
  }
  return new Request(`https://cash-ly.com${path}`, { method, headers, body })
}

describe('Phase B-Lite pre-session IP backstops', () => {
  it('hashes the trusted Cloudflare source IP and keeps users and categories isolated', async () => {
    const shared = limiter()
    const env = phaseBLiteEnv({ SHOP_IP_LIMITER: shared, CUSTOMER_MUTATION_IP_LIMITER: shared })
    await applyPreSessionRateLimits({ request: request('/api/customer/shop', 'POST', '{}'), env,
      categories: ['shop', 'customer_mutation'] })
    await applyPreSessionRateLimits({ request: request('/api/customer/shop', 'POST', '{}'), env,
      categories: ['shop'] })
    await applyPreSessionRateLimits({ request: request('/api/customer/shop', 'POST', '{}', '203.0.113.10'), env,
      categories: ['shop'] })

    const keys = shared.limit.mock.calls.map(([input]) => input.key as string)
    expect(keys).toHaveLength(4)
    expect(keys[0]).toMatch(/^shop:[0-9a-f]{64}$/)
    expect(keys[1]).toMatch(/^customer_mutation:[0-9a-f]{64}$/)
    expect(keys[2]).toBe(keys[0])
    expect(keys[3]).not.toBe(keys[0])
    expect(keys.join(' ')).not.toContain('203.0.113')
  })

  it('returns the shared 429 response when any backstop denies and evaluates every bucket', async () => {
    const shop = limiter(false)
    const mutation = limiter()
    const api = limiter()
    const env = phaseBLiteEnv({ SHOP_IP_LIMITER: shop, CUSTOMER_MUTATION_IP_LIMITER: mutation,
      CUSTOMER_API_IP_LIMITER: api })
    const response = await applyPreSessionRateLimits({ request: request('/api/customer/shop', 'POST', '{}'), env,
      categories: ['shop', 'customer_mutation', 'customer_api'] })
    expect(response?.status).toBe(429)
    expect(response?.headers.get('cache-control')).toBe('no-store')
    expect(await response?.json()).toEqual({ error: 'rate_limited' })
    expect(shop.limit).toHaveBeenCalledOnce()
    expect(mutation.limit).toHaveBeenCalledOnce()
    expect(api.limit).toHaveBeenCalledOnce()
  })

  it('fails open without a trusted source IP and never creates a shared fallback bucket', async () => {
    const shop = limiter(false)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const response = await applyPreSessionRateLimits({
      request: new Request('https://cash-ly.com/api/customer/shop'),
      env: phaseBLiteEnv({ SHOP_IP_LIMITER: shop }), categories: ['shop'],
    })
    expect(response).toBeNull()
    expect(shop.limit).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith(JSON.stringify({
      event: 'pre_session_source_ip_unavailable', category: 'shop',
    }))
    warning.mockRestore()
  })

  it('fails open on binding exceptions with a category-only safe event', async () => {
    const failure = { limit: vi.fn(async () => { throw new Error('binding failure for 203.0.113.9') }) } as RateLimit
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await applyPreSessionRateLimits({ request: request('/api/me'),
      env: phaseBLiteEnv({ CUSTOMER_API_IP_LIMITER: failure }), categories: ['customer_api'] })
    expect(response).toBeNull()
    expect(log).toHaveBeenCalledWith(JSON.stringify({
      event: 'pre_session_rate_limit_error', category: 'customer_api',
    }))
    expect(JSON.stringify(log.mock.calls)).not.toContain('203.0.113.9')
    expect(JSON.stringify(log.mock.calls)).not.toContain('binding failure')
    log.mockRestore()
  })

  it('rejects auth starts before OIDC cleanup or flow storage can be reached', async () => {
    const auth = limiter(false)
    const response = await worker.fetch(request('/auth/google/start'), phaseBLiteEnv({ AUTH_START_IP_LIMITER: auth }) as WorkerEnv)
    expect(response.status).toBe(429)
    expect(auth.limit).toHaveBeenCalledOnce()
  })

  it('applies Shop, mutation, and API buckets before session, provider, or DO work', async () => {
    const shop = limiter(false)
    const mutation = limiter()
    const api = limiter()
    const env = { ...phaseBLiteEnv({ SHOP_IP_LIMITER: shop, CUSTOMER_MUTATION_IP_LIMITER: mutation,
      CUSTOMER_API_IP_LIMITER: api }), CASHLY_WEB_ORIGIN: 'https://cash-ly.com' } as WorkerEnv
    const response = await worker.fetch(request('/api/customer/shop', 'POST', '{"productUrl":"https://example.com"}'), env)
    expect(response.status).toBe(429)
    expect(api.limit).toHaveBeenCalledOnce()
    expect(mutation.limit).toHaveBeenCalledOnce()
    expect(shop.limit).toHaveBeenCalledOnce()
  })

  it('rejects an oversized declared Shop body before consuming an IP quota', async () => {
    const limitEnv = phaseBLiteEnv()
    const env = { ...limitEnv, CASHLY_WEB_ORIGIN: 'https://cash-ly.com' } as WorkerEnv
    const oversized = request('/api/customer/shop', 'POST', '{}')
    oversized.headers.set('content-length', '4097')
    const response = await worker.fetch(oversized, env)
    expect(response.status).toBe(413)
    expect((limitEnv.CUSTOMER_API_IP_LIMITER as ReturnType<typeof limiter>).limit).not.toHaveBeenCalled()
    expect((limitEnv.CUSTOMER_MUTATION_IP_LIMITER as ReturnType<typeof limiter>).limit).not.toHaveBeenCalled()
    expect((limitEnv.SHOP_IP_LIMITER as ReturnType<typeof limiter>).limit).not.toHaveBeenCalled()
  })

  it.each([
    ['/api/customer/orders', 'ORDER_CLAIM_IP_LIMITER'],
    ['/api/customer/withdrawals', 'FINANCIAL_IP_LIMITER'],
    ['/api/customer/replacements/123e4567-e89b-12d3-a456-426614174000', 'FINANCIAL_IP_LIMITER'],
  ] as const)('rejects %s before its downstream business service', async (path, bindingName) => {
    const endpoint = limiter(false)
    const env = { ...phaseBLiteEnv({ [bindingName]: endpoint }), CASHLY_WEB_ORIGIN: 'https://cash-ly.com' } as WorkerEnv
    const response = await worker.fetch(request(path, 'POST', '{}'), env)
    expect(response.status).toBe(429)
    expect(endpoint.limit).toHaveBeenCalledOnce()
  })

  it('limits identity decisions before pending-identity resolution or mutation', async () => {
    const identity = limiter(false)
    const env = { ...phaseBLiteEnv({ IDENTITY_DECISION_IP_LIMITER: identity }),
      CASHLY_WEB_ORIGIN: 'https://cash-ly.com' } as WorkerEnv
    const response = await worker.fetch(request('/auth/identity/decision', 'POST', '{"action":"create_new"}'), env)
    expect(response.status).toBe(429)
    expect(identity.limit).toHaveBeenCalledOnce()
  })

  it('ordinary customer reads use only the broad API backstop', async () => {
    const api = limiter(false)
    const shop = limiter()
    const mutation = limiter()
    const env = phaseBLiteEnv({ CUSTOMER_API_IP_LIMITER: api, SHOP_IP_LIMITER: shop,
      CUSTOMER_MUTATION_IP_LIMITER: mutation }) as WorkerEnv
    const response = await worker.fetch(request('/api/customer/dashboard'), env)
    expect(response.status).toBe(429)
    expect(api.limit).toHaveBeenCalledOnce()
    expect(shop.limit).not.toHaveBeenCalled()
    expect(mutation.limit).not.toHaveBeenCalled()
  })

  it('excludes OAuth callbacks, Telegram webhook, homepage, and health', async () => {
    const env = phaseBLiteEnv()
    const assets = { fetch: vi.fn(async () => new Response('home')) }
    const callback = await worker.fetch(request('/auth/google/callback'), env as WorkerEnv)
    const webhook = await worker.fetch(request('/telegram/webhook', 'POST', '{}'), {
      ...env, TELEGRAM_WEBHOOK_SECRET: 'expected',
    } as WorkerEnv)
    const homepage = await worker.fetch(request('/'), { ...env, ASSETS: assets } as WorkerEnv)
    const health = await worker.fetch(request('/health'), env as WorkerEnv)
    expect(callback.status).not.toBe(429)
    expect(webhook.status).not.toBe(429)
    expect(homepage.status).toBe(200)
    expect(health.status).toBe(200)
    expect(Object.values(env).every(binding => (binding as ReturnType<typeof limiter>).limit.mock.calls.length === 0)).toBe(true)
  })

  it('declares seven non-colliding bindings without changing the Phase A limits', () => {
    const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')) as {
      ratelimits: Array<{ name: string; namespace_id: string; simple: { limit: number; period: number } }>
    }
    const values = Object.fromEntries(config.ratelimits.map(binding => [binding.name, binding.simple]))
    expect(values).toMatchObject({
      AUTH_START_IP_LIMITER: { limit: 30, period: 60 },
      SHOP_IP_LIMITER: { limit: 60, period: 60 },
      ORDER_CLAIM_IP_LIMITER: { limit: 60, period: 60 },
      FINANCIAL_IP_LIMITER: { limit: 30, period: 60 },
      IDENTITY_DECISION_IP_LIMITER: { limit: 60, period: 60 },
      CUSTOMER_MUTATION_IP_LIMITER: { limit: 120, period: 60 },
      CUSTOMER_API_IP_LIMITER: { limit: 300, period: 60 },
      SHOP_BURST_LIMITER: { limit: 3, period: 10 },
      SHOP_MINUTE_LIMITER: { limit: 8, period: 60 },
    })
    expect(config.ratelimits).toHaveLength(24)
    expect(new Set(config.ratelimits.map(binding => binding.namespace_id)).size).toBe(24)
  })
})
