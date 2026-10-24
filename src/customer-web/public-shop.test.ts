import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ generate: vi.fn(), feature: vi.fn(), business: vi.fn(), verify: vi.fn() }))
vi.mock('../aliexpress/affiliate-links', async (original) => ({
  ...(await original<typeof import('../aliexpress/affiliate-links')>()),
  generateSmartAffiliateOfferResult: mocks.generate,
}))
vi.mock('../feature-controls/service', () => ({ checkFeatureControl: mocks.feature }))
vi.mock('../cashback/config', () => ({ getCashbackBusinessConfig: mocks.business }))
vi.mock('./turnstile', () => ({ verifyPublicTurnstile: mocks.verify }))
import { postPublicShop } from './public-shop'

const origin = 'https://cashly.example'
const allow = { limit: vi.fn(async () => ({ success: true })) }
const env = { CASHLY_WEB_ORIGIN: origin, SHOP_BURST_LIMITER: allow, SHOP_MINUTE_LIMITER: allow } as never
const request = (body: object, headers: Record<string, string> = {}) => new Request(`${origin}/api/public/shop`, {
  method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
})
const valid = { productUrl: 'https://www.aliexpress.com/item/1005001234567890.html', countryCode: 'DZ', turnstileToken: 'fresh-test-token' }

describe('public link generation boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.feature.mockResolvedValue({ enabled: true })
    mocks.business.mockResolvedValue({ customerCommissionShareBps: 7000 })
    mocks.verify.mockResolvedValue(true)
    mocks.generate.mockResolvedValue({
      offers: [{ key: 'standard', label: 'Offer', affiliateUrl: 'https://s.click.aliexpress.com/e/_safe', trackingId: 'private', sourceValue: 'private' }],
      indicativePriceUsd: '20.00', ordinaryCommissionRateBps: 1000,
    })
  })

  it('generates without a session and returns only safe derived presentation fields', async () => {
    const response = await postPublicShop(request(valid), env)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      offers: [{ key: 'standard', label: 'Offer', url: 'https://s.click.aliexpress.com/e/_safe' }],
      indicativePriceUsd: '20.00', estimatedCashbackUsd: '1.40',
    })
    expect(mocks.generate).toHaveBeenCalledWith(valid.productUrl, env, 'DZ')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(JSON.stringify(await postPublicShop(request(valid), env).then(r => r.json()))).not.toMatch(/commission|share|7000|1000/)
  })

  it('accepts a maximum-length Turnstile token within the bounded public request', async () => {
    expect((await postPublicShop(request({ ...valid, turnstileToken: 'x'.repeat(2048) }), env)).status).toBe(200)
    expect(mocks.verify).toHaveBeenCalledOnce()
  })

  it('rejects cross-origin, unsupported markets, excess metadata, and oversized bodies before provider work', async () => {
    expect((await postPublicShop(request(valid, { origin: 'https://evil.example' }), env)).status).toBe(403)
    expect((await postPublicShop(request({ ...valid, countryCode: 'XX' }), env)).status).toBe(400)
    expect((await postPublicShop(request({ ...valid, productUrl: 'https://evil.example/item/1005001234567890.html' }), env)).status).toBe(422)
    expect((await postPublicShop(request({ ...valid, orderId: '123' }), env)).status).toBe(400)
    expect((await postPublicShop(request({ ...valid, productUrl: 'a'.repeat(5000) }), env)).status).toBe(413)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('does not return provider internals or success on feature/provider failure', async () => {
    mocks.feature.mockResolvedValueOnce({ enabled: false })
    expect((await postPublicShop(request(valid), env)).status).toBe(503)
    mocks.generate.mockRejectedValueOnce(new Error('temporary_failure'))
    expect((await postPublicShop(request(valid), env)).status).toBe(503)
    mocks.generate.mockResolvedValueOnce({ offers: [{ affiliateUrl: 'https://evil.example/' }], indicativePriceUsd: null })
    expect((await postPublicShop(request(valid), env)).status).toBe(503)
  })

  it('still returns a usable link when price, commission, or business settings are unavailable', async () => {
    mocks.generate.mockResolvedValueOnce({ offers: [{ key: 'standard', label: 'Offer', affiliateUrl: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: '20.00', ordinaryCommissionRateBps: null })
    expect((await (await postPublicShop(request(valid), env)).json() as { estimatedCashbackUsd: string | null }).estimatedCashbackUsd).toBeNull()
    mocks.generate.mockResolvedValueOnce({ offers: [{ key: 'standard', label: 'Offer', affiliateUrl: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: null, ordinaryCommissionRateBps: 1000 })
    expect((await (await postPublicShop(request(valid), env)).json() as { estimatedCashbackUsd: string | null }).estimatedCashbackUsd).toBeNull()
    mocks.business.mockRejectedValueOnce(new Error('unavailable'))
    expect((await (await postPublicShop(request(valid), env)).json() as { estimatedCashbackUsd: string | null }).estimatedCashbackUsd).toBeNull()
  })

  it('rate-limits an unauthenticated source before feature or provider calls', async () => {
    allow.limit.mockResolvedValueOnce({ success: false })
    const response = await postPublicShop(request(valid, { 'cf-connecting-ip': '203.0.113.10' }), env)
    expect(response.status).toBe(429)
    expect(mocks.feature).not.toHaveBeenCalled()
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('rejects missing or failed verification before provider work', async () => {
    expect((await postPublicShop(request({ ...valid, turnstileToken: undefined }), env)).status).toBe(403)
    mocks.verify.mockResolvedValueOnce(false)
    const failure = await postPublicShop(request(valid), env)
    expect(failure.status).toBe(403)
    expect(await failure.json()).toEqual({ error: 'verification_required' })
    expect(mocks.feature).not.toHaveBeenCalled()
    expect(mocks.generate).not.toHaveBeenCalled()
  })
})
