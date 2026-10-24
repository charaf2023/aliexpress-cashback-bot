import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveMutation: vi.fn(), resolveSession: vi.fn(), shop: vi.fn(), order: vi.fn(),
  options: vi.fn(), withdrawal: vi.fn(), locale: vi.fn(), listSupport: vi.fn(),
  getSupport: vi.fn(), createSupport: vi.fn(), replySupport: vi.fn(),
  replacementOptions: vi.fn(), replacement: vi.fn(),
  getCountry: vi.fn(), updateCountry: vi.fn(),
  claim: vi.fn(),
  feature: vi.fn(),
  deliver: vi.fn(),
  markNotificationRead: vi.fn(), countUnreadNotifications: vi.fn(),
  business: vi.fn(),
}))

vi.mock('../auth/http', () => ({
  configuredRequestOrigin: (request: Request, expectedOrigin: string) => new URL(request.url).origin === expectedOrigin,
  resolveCustomerMutation: mocks.resolveMutation,
  resolveCustomerSession: mocks.resolveSession,
}))
vi.mock('./actions', () => ({
  createCustomerShoppingOfferResult: mocks.shop,
  getCustomerOrderDetail: mocks.order,
  getCustomerWithdrawalOptions: mocks.options,
  submitCustomerWithdrawal: mocks.withdrawal,
  getCustomerReplacementOptions: mocks.replacementOptions,
  submitCustomerReplacement: mocks.replacement,
  updateCustomerLocale: mocks.locale,
  getCustomerCountry: mocks.getCountry,
  updateCustomerCountry: mocks.updateCountry,
  submitCustomerOrderClaim: mocks.claim,
  listCustomerWebSupport: mocks.listSupport,
  getCustomerWebSupport: mocks.getSupport,
  createCustomerWebSupport: mocks.createSupport,
  replyCustomerWebSupport: mocks.replySupport,
}))
vi.mock('../feature-controls/service', () => ({
  checkFeatureControl: mocks.feature,
  featureTemporarilyUnavailableResponse: () => Response.json(
    { error: 'feature_temporarily_unavailable' },
    { status: 503, headers: { 'cache-control': 'no-store' } },
  ),
}))
vi.mock('../support/service', () => ({ deliverSupportOutbox: mocks.deliver }))
vi.mock('../cashback/config', () => ({ getCashbackBusinessConfig: mocks.business }))
vi.mock('../notifications/read-state',()=>({
  markCustomerNotificationRead:mocks.markNotificationRead,
  countCustomerUnreadNotifications:mocks.countUnreadNotifications,
}))

import {
  getCustomerOrderDetailHttp,
  getCustomerReplacementOptionsHttp,
  getCustomerCountryHttp,
  postCustomerCountry,
  postCustomerLocale,
  postCustomerNotificationRead,
  postCustomerShop,
  postCustomerOrderClaim,
  postCustomerReplacement,
  postCustomerSupport,
  postCustomerSupportReply,
  postCustomerWithdrawal,
} from './actions-http'

const origin = 'https://cashly.example'
const allow = { limit: vi.fn(async () => ({ success: true })) }
const env = {
  DATABASE_URL: 'unused', CASHLY_WEB_ORIGIN: origin,
  CUSTOMER_READ_BURST_LIMITER: allow, CUSTOMER_READ_MINUTE_LIMITER: allow,
  SHOP_BURST_LIMITER: allow, SHOP_MINUTE_LIMITER: allow,
  ORDER_CLAIM_BURST_LIMITER: allow, ORDER_CLAIM_MINUTE_LIMITER: allow,
  SUPPORT_CREATE_BURST_LIMITER: allow, SUPPORT_CREATE_MINUTE_LIMITER: allow,
  SUPPORT_REPLY_BURST_LIMITER: allow, SUPPORT_REPLY_MINUTE_LIMITER: allow,
  ACCOUNT_MUTATION_BURST_LIMITER: allow, ACCOUNT_MUTATION_MINUTE_LIMITER: allow,
  FINANCIAL_MUTATION_BURST_LIMITER: allow, FINANCIAL_MUTATION_MINUTE_LIMITER: allow,
} as never
const session = { ok: true, session: { userId: 71, locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmed: true } }
const request = (path: string, body: object) => new Request(`${origin}${path}`, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const deny = { limit: vi.fn(async () => ({ success: false })) }
function setLimiter(name: string, limiter = deny) { (env as Record<string, unknown>)[name] = limiter }

describe('C2 customer action HTTP boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(env as object)) {
      if (key.endsWith('_LIMITER')) setLimiter(key, allow)
    }
    mocks.resolveMutation.mockResolvedValue(session)
    mocks.resolveSession.mockResolvedValue(session)
    mocks.feature.mockResolvedValue({ enabled: true })
    mocks.business.mockResolvedValue({ customerCommissionShareBps: 7000 })
    mocks.deliver.mockResolvedValue({ sent: 1, manualReview: 0 })
    mocks.markNotificationRead.mockResolvedValue({notificationId:41,readAt:'2026-10-14T05:00:00.000Z'})
    mocks.countUnreadNotifications.mockResolvedValue(3)
  })

  it('fails closed before shopping when the session or CSRF boundary rejects', async () => {
    mocks.resolveMutation.mockResolvedValue({ ok: false, error: 'invalid_csrf' })
    const result = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(result.status).toBe(403)
    expect(mocks.shop).not.toHaveBeenCalled()
  })

  it('rejects declared and streamed oversized bodies before session or business work', async () => {
    const declared = new Request(`${origin}/api/customer/orders`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'content-length': '513' }, body: '{}',
    })
    expect((await postCustomerOrderClaim(declared, env)).status).toBe(413)
    const streamed = new Request(`${origin}/api/customer/orders`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: 'x'.repeat(513),
    })
    expect((await postCustomerOrderClaim(streamed, env)).status).toBe(413)
    expect(mocks.resolveMutation).not.toHaveBeenCalled()
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('accepts the byte boundary, then preserves JSON and domain validation', async () => {
    const exact = new Request(`${origin}/api/customer/orders`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: ' '.repeat(512),
    })
    expect((await postCustomerOrderClaim(exact, env)).status).toBe(400)
    expect(mocks.resolveMutation).toHaveBeenCalledOnce()
    expect((await postCustomerOrderClaim(new Request(`${origin}/api/customer/orders`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{bad',
    }), env)).status).toBe(400)
    mocks.claim.mockRejectedValueOnce(new Error('invalid_order_id'))
    expect((await postCustomerOrderClaim(request('/api/customer/orders', { orderId: '123' }), env)).status).toBe(422)
    expect(mocks.claim).toHaveBeenCalledOnce()
  })

  it('returns 429 before Shop provider or Durable Object admission', async () => {
    setLimiter('SHOP_BURST_LIMITER')
    const result = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(result.status).toBe(429)
    expect(await result.json()).toEqual({ error: 'rate_limited' })
    expect(result.headers.get('cache-control')).toBe('no-store')
    expect(mocks.shop).not.toHaveBeenCalled()
  })

  it('returns a no-store 503 before disabled non-financial business actions', async () => {
    mocks.feature.mockResolvedValue({ enabled: false })
    const responses = await Promise.all([
      postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env),
      postCustomerOrderClaim(request('/api/customer/orders', { orderId: '12345678901234567890' }), env),
      postCustomerSupport(request('/api/customer/support', { category: 'order', message: 'Help', idempotencyKey: 'support_key_1234' }), env),
      postCustomerSupportReply(request('/api/customer/support/ref/messages', { message: 'Help', idempotencyKey: 'support_key_1234' }), 'ref', env),
    ])
    for (const response of responses) {
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toEqual({ error: 'feature_temporarily_unavailable' })
    }
    expect(mocks.resolveMutation).not.toHaveBeenCalled()
    expect(mocks.shop).not.toHaveBeenCalled()
    expect(mocks.claim).not.toHaveBeenCalled()
    expect(mocks.createSupport).not.toHaveBeenCalled()
    expect(mocks.replySupport).not.toHaveBeenCalled()
  })

  it('uses independent country and locale controls and stops before account mutation', async () => {
    mocks.feature.mockImplementation(async (featureId:string) => ({ enabled: !['COUNTRY_CHANGES','LOCALE_CHANGES'].includes(featureId) }))
    const country=await postCustomerCountry(request('/api/customer/country',{countryCode:'FR'}),env)
    const locale=await postCustomerLocale(request('/api/customer/locale',{locale:'fr'}),env)
    expect(country.status).toBe(503)
    expect(locale.status).toBe(503)
    expect(mocks.feature).toHaveBeenCalledWith('COUNTRY_CHANGES',env,'account_mutation')
    expect(mocks.feature).toHaveBeenCalledWith('LOCALE_CHANGES',env,'account_mutation')
    expect(mocks.updateCountry).not.toHaveBeenCalled()
    expect(mocks.locale).not.toHaveBeenCalled()
  })

  it('authenticates financial actions before the breaker and rejects before mutation', async () => {
    mocks.feature.mockResolvedValue({ enabled: false })
    const withdrawal = await postCustomerWithdrawal(request('/api/customer/withdrawals', {
      expectedAmountUsd: '5.00', allocations: [], idempotencyKey: 'request_key_123456', confirmed: true,
    }), env)
    const replacementReference = '123e4567-e89b-42d3-a456-426614174000'
    const replacement = await postCustomerReplacement(request(`/api/customer/replacements/${replacementReference}`, {
      paymentMethodId: 2, destinationType: 'usdt_wallet',
      destinationData: { walletAddress: 'wallet123', walletNetwork: 'TRC20' },
      idempotencyKey: 'replacement_key_1234', confirmed: true,
    }), replacementReference, env)
    expect(withdrawal.status).toBe(503)
    expect(replacement.status).toBe(503)
    expect(mocks.resolveMutation).toHaveBeenCalledTimes(2)
    expect(mocks.withdrawal).not.toHaveBeenCalled()
    expect(mocks.replacement).not.toHaveBeenCalled()
  })

  it('fails closed before business work when a limiter binding is unavailable', async () => {
    setLimiter('SHOP_BURST_LIMITER', { limit: vi.fn(async () => { throw new Error('binding failed') }) })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const result = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(result.status).toBe(503)
    expect(await result.json()).toEqual({ error: 'unavailable' })
    expect(mocks.shop).not.toHaveBeenCalled()
    expect(JSON.stringify(log.mock.calls)).not.toContain('71')
    expect(JSON.stringify(log.mock.calls)).not.toContain('binding failed')
    log.mockRestore()
  })

  it('returns 429 before every protected write service or outbox path', async () => {
    setLimiter('ORDER_CLAIM_BURST_LIMITER')
    expect((await postCustomerOrderClaim(request('/api/customer/orders', { orderId: '12345678901234567890' }), env)).status).toBe(429)
    expect(mocks.claim).not.toHaveBeenCalled()

    setLimiter('SUPPORT_CREATE_BURST_LIMITER')
    expect((await postCustomerSupport(request('/api/customer/support', { category: 'order', message: 'Help', idempotencyKey: 'support_key_1234' }), env)).status).toBe(429)
    expect(mocks.createSupport).not.toHaveBeenCalled()

    setLimiter('SUPPORT_REPLY_BURST_LIMITER')
    expect((await postCustomerSupportReply(request('/api/customer/support/ref/messages', { message: 'Help', idempotencyKey: 'support_key_1234' }), 'ref', env)).status).toBe(429)
    expect(mocks.replySupport).not.toHaveBeenCalled()

    setLimiter('FINANCIAL_MUTATION_BURST_LIMITER')
    expect((await postCustomerWithdrawal(request('/api/customer/withdrawals', {
      expectedAmountUsd: '5.00', allocations: [], idempotencyKey: 'request_key_123456', confirmed: true,
    }), env)).status).toBe(429)
    expect(mocks.withdrawal).not.toHaveBeenCalled()
    const replacementReference = '123e4567-e89b-42d3-a456-426614174000'
    expect((await postCustomerReplacement(request(`/api/customer/replacements/${replacementReference}`, {
      paymentMethodId: 2, destinationType: 'usdt_wallet',
      destinationData: { walletAddress: 'wallet123', walletNetwork: 'TRC20' },
      idempotencyKey: 'replacement_key_1234', confirmed: true,
    }), replacementReference, env)).status).toBe(429)
    expect(mocks.replacement).not.toHaveBeenCalled()

    setLimiter('ACCOUNT_MUTATION_BURST_LIMITER')
    expect((await postCustomerCountry(request('/api/customer/country', { countryCode: 'FR' }), env)).status).toBe(429)
    expect((await postCustomerLocale(request('/api/customer/locale', { locale: 'fr' }), env)).status).toBe(429)
    expect(mocks.updateCountry).not.toHaveBeenCalled()
    expect(mocks.locale).not.toHaveBeenCalled()
  })

  it('derives tracked-shopping customer authority only from the session', async () => {
    mocks.shop.mockResolvedValue({ offers: [{ key: 'standard', label: 'Standard', url: 'https://s.click.aliexpress.com/example' }], indicativePriceUsd: null, ordinaryCommissionRateBps: null })
    const result = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(result.status).toBe(200)
    expect(mocks.shop).toHaveBeenCalledWith(71, 'https://www.aliexpress.com/item/1.html', env)
  })

  it('returns the same customer-safe server estimate for authenticated Shop', async () => {
    mocks.shop.mockResolvedValue({ offers: [{ key: 'standard', label: 'Standard', url: 'https://s.click.aliexpress.com/example' }],
      indicativePriceUsd: '20.00', ordinaryCommissionRateBps: 1000 })
    const response = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toEqual({ offers: [{ key: 'standard', label: 'Standard', url: 'https://s.click.aliexpress.com/example' }],
      indicativePriceUsd: '20.00', estimatedCashbackUsd: '1.40' })
    expect(JSON.stringify(body)).not.toMatch(/commission|share|7000|1000/)
  })

  it('marks exactly one owned notification from the authenticated session and is idempotent',async()=>{
    const first=await postCustomerNotificationRead(request('/api/customer/notifications/41/read',{}),'41',env)
    expect(first.status).toBe(200)
    expect(mocks.markNotificationRead).toHaveBeenCalledWith(71,41,env)
    expect(await first.json()).toEqual({notificationId:41,readAt:'2026-10-14T05:00:00.000Z',unreadNotificationCount:3})
    const second=await postCustomerNotificationRead(request('/api/customer/notifications/41/read',{}),'41',env)
    expect(second.status).toBe(200)
    expect(mocks.markNotificationRead).toHaveBeenCalledTimes(2)
  })

  it('cannot mark another customer notification or smuggle writable fields',async()=>{
    expect((await postCustomerNotificationRead(request('/api/customer/notifications/41/read',{userId:999}),'41',env)).status).toBe(400)
    expect(mocks.markNotificationRead).not.toHaveBeenCalled()
    mocks.markNotificationRead.mockResolvedValueOnce(null)
    expect((await postCustomerNotificationRead(request('/api/customer/notifications/99/read',{}),'99',env)).status).toBe(404)
    expect(mocks.markNotificationRead).toHaveBeenCalledWith(71,99,env)
  })

  it('binds an Order-ID claim only to the authenticated session customer', async () => {
    mocks.claim.mockResolvedValue({ result: 'awaiting_order', claimCreated: true, claimStatus: 'awaiting_order' })
    const result = await postCustomerOrderClaim(request('/api/customer/orders', { orderId: '12345678901234567890' }), env)
    expect(result.status).toBe(201)
    expect(mocks.claim).toHaveBeenCalledWith(71, '12345678901234567890', env)
    expect(await result.json()).toEqual({ result: 'awaiting_order', claimCreated: true, claimStatus: 'awaiting_order' })
  })

  it('rejects customer authority smuggling and cross-owner conflicts safely', async () => {
    const smuggled = await postCustomerOrderClaim(request('/api/customer/orders', { orderId: '12345678901234567890', userId: 999 }), env)
    expect(smuggled.status).toBe(400)
    expect(mocks.claim).not.toHaveBeenCalled()
    mocks.claim.mockResolvedValue({ result: 'already_claimed', claimCreated: false, claimStatus: null })
    const conflict = await postCustomerOrderClaim(request('/api/customer/orders', { orderId: '12345678901234567890' }), env)
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({ error: 'already_claimed' })
  })

  it('preserves the unavailable order-claim HTTP response contract', async () => {
    mocks.claim.mockRejectedValue(new Error('database unavailable'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const result = await postCustomerOrderClaim(
      request('/api/customer/orders', { orderId: '12345678901234567890' }),
      env,
    )
    expect(result.status).toBe(503)
    expect(await result.json()).toEqual({ error: 'unavailable' })
  })

  it('preserves the existing mutation boundary for unauthenticated, CSRF, Origin, and JSON failures', async () => {
    for (const error of ['unauthenticated', 'invalid_csrf', 'invalid_origin', 'invalid_request'] as const) {
      mocks.resolveMutation.mockResolvedValueOnce({ ok: false, error })
      const result = await postCustomerOrderClaim(request('/api/customer/orders', { orderId: '12345678901234567890' }), env)
      expect(result.status).toBe(error === 'unauthenticated' ? 401 : error === 'invalid_request' ? 415 : 403)
    }
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('fails safely when destination onboarding or provider support is unavailable', async () => {
    mocks.shop.mockRejectedValueOnce(new Error('onboarding_required'))
    const onboarding = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(onboarding.status).toBe(409)
    expect(await onboarding.json()).toEqual({ error: 'destination_required' })
    mocks.shop.mockRejectedValueOnce(new Error('unsupported'))
    const unsupported = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(unsupported.status).toBe(422)
    expect(await unsupported.json()).toEqual({ error: 'destination_unavailable' })
  })

  it('owner-scopes opaque order lookup and returns the same response for random or foreign references', async () => {
    mocks.order.mockResolvedValue(null)
    const result = await getCustomerOrderDetailHttp(
      new Request(`${origin}/api/customer/orders/00000000-0000-4000-8000-000000000000`),
      '00000000-0000-4000-8000-000000000000', env,
    )
    expect(result.status).toBe(404)
    expect(mocks.order).toHaveBeenCalledWith(71, 'ar', '00000000-0000-4000-8000-000000000000', env)
  })

  it('rejects browser-selected customer IDs and arbitrary withdrawal amounts outside the strict contract', async () => {
    const result = await postCustomerWithdrawal(request('/api/customer/withdrawals', {
      expectedAmountUsd: '999999', allocations: [], idempotencyKey: 'a'.repeat(16), confirmed: true, userId: 999,
    }), env)
    expect(result.status).toBe(400)
    expect(mocks.withdrawal).not.toHaveBeenCalled()
  })

  it('passes exact decimal strings and bounded allocations to the authoritative withdrawal service', async () => {
    mocks.withdrawal.mockResolvedValue({ successful: true, result: 'requested', requestedAmountUsd: '5.00' })
    const body = { expectedAmountUsd: '5.00', idempotencyKey: 'request_key_123456', confirmed: true, allocations: [{ paymentMethodId: 2, amountUsd: '5.00', destinationType: 'usdt_wallet', destinationData: { walletAddress: 'wallet123', walletNetwork: 'TRC20' } }] }
    const result = await postCustomerWithdrawal(request('/api/customer/withdrawals', body), env)
    expect(result.status).toBe(201)
    expect(mocks.withdrawal).toHaveBeenCalledWith({ userId: 71, expectedAmountUsd: '5.00', allocations: body.allocations, idempotencyKey: body.idempotencyKey }, env)
  })

  it('accepts only version-tagged manual destination fields from the authenticated customer', async () => {
    mocks.withdrawal.mockResolvedValue({ successful: true, result: 'requested', requestedAmountUsd: '5.00' })
    const allocation = { paymentMethodId: 3, amountUsd: '5.00', destinationType: 'manual_payout',
      presentationRevision: 2, destinationData: { accountName: 'Synthetic Customer', accountNumber: '001234' } }
    const body = { expectedAmountUsd: '5.00', idempotencyKey: 'manual_request_1234', confirmed: true, allocations: [allocation] }
    expect((await postCustomerWithdrawal(request('/api/customer/withdrawals', body), env)).status).toBe(201)
    expect(mocks.withdrawal).toHaveBeenCalledWith({ userId: 71, expectedAmountUsd: '5.00',
      allocations: [allocation], idempotencyKey: body.idempotencyKey }, env)
    mocks.withdrawal.mockClear()
    expect((await postCustomerWithdrawal(request('/api/customer/withdrawals', { ...body,
      allocations: [{ ...allocation, destinationData: { ...allocation.destinationData, 'bad-key!': 'injection' } }] }), env)).status).toBe(400)
    expect((await postCustomerWithdrawal(request('/api/customer/withdrawals', { ...body,
      allocations: [{ ...allocation, presentationRevision: undefined }] }), env)).status).toBe(400)
    expect(mocks.withdrawal).not.toHaveBeenCalled()
  })

  it('lists replacement requests only for the verified session customer', async () => {
    mocks.replacementOptions.mockResolvedValue({ requests: [], methods: [] })
    const result = await getCustomerReplacementOptionsHttp(new Request(`${origin}/api/customer/replacements`), env)
    expect(result.status).toBe(200)
    expect(mocks.replacementOptions).toHaveBeenCalledWith(71, 'ar', env)
  })

  it('replaces an eligible failed allocation through an opaque owner-scoped reference', async () => {
    const reference = '123e4567-e89b-42d3-a456-426614174000'
    mocks.replacement.mockResolvedValue({ code: 'created', state: 'processing' })
    const body = { paymentMethodId: 2, destinationType: 'usdt_wallet', destinationData: { walletAddress: 'wallet123', walletNetwork: 'TRC20' }, idempotencyKey: 'replacement_key_1234', confirmed: true }
    const result = await postCustomerReplacement(request(`/api/customer/replacements/${reference}`, body), reference, env)
    expect(result.status).toBe(201)
    expect(await result.json()).toEqual({ result: 'created', state: 'processing' })
    expect(mocks.replacement).toHaveBeenCalledWith({ userId: 71, reference, paymentMethodId: 2, destinationData: body.destinationData, idempotencyKey: body.idempotencyKey }, env)
  })

  it('keeps foreign and missing replacement references indistinguishable and never exposes internal IDs', async () => {
    const reference = '123e4567-e89b-42d3-a456-426614174000'
    mocks.replacement.mockResolvedValue({ code: 'not_found', state: null, allocationId: 999 })
    const result = await postCustomerReplacement(request(`/api/customer/replacements/${reference}`, { paymentMethodId: 2, destinationType: 'mobile_topup', destinationData: { phoneNumber: '+213555000000', mobileOperator: 'Operator' }, idempotencyKey: 'replacement_key_1234', confirmed: true }), reference, env)
    expect(result.status).toBe(404)
    expect(JSON.stringify(await result.json())).not.toContain('999')
  })

  it('rejects replacement schema smuggling before reaching the state machine', async () => {
    const reference = '123e4567-e89b-42d3-a456-426614174000'
    const result = await postCustomerReplacement(request(`/api/customer/replacements/${reference}`, { paymentMethodId: 2, destinationType: 'usdt_wallet', destinationData: { walletAddress: 'wallet123', walletNetwork: 'TRC20' }, idempotencyKey: 'replacement_key_1234', confirmed: true, allocationId: 999 }), reference, env)
    expect(result.status).toBe(400)
    expect(mocks.replacement).not.toHaveBeenCalled()
  })

  it('persists only the canonical supported locale and keeps support owner-scoped', async () => {
    mocks.locale.mockResolvedValue({ locale: 'fr' })
    expect((await postCustomerLocale(request('/api/customer/locale', { locale: 'fr' }), env)).status).toBe(200)
    expect(mocks.locale).toHaveBeenCalledWith(71, 'fr', env)
    mocks.createSupport.mockResolvedValue({ reference: 'opaque', created: true })
    const support = await postCustomerSupport(request('/api/customer/support', { category: 'order', message: 'Help', idempotencyKey: 'support_key_1234' }), env)
    expect(support.status).toBe(201)
    expect(mocks.createSupport).toHaveBeenCalledWith(expect.objectContaining({ userId: 71, locale: 'ar' }), env)
  })

  it('kicks immediate bounded Telegram delivery after a committed Website support write', async () => {
    mocks.createSupport.mockResolvedValue({ reference: 'opaque', created: true })
    const pending: Promise<unknown>[] = []
    const executionContext = { waitUntil: vi.fn((promise: Promise<unknown>) => pending.push(promise)) }
    const response = await postCustomerSupport(
      request('/api/customer/support', { category: 'order', message: 'Help', idempotencyKey: 'support_key_1234' }),
      env,
      executionContext,
    )
    expect(response.status).toBe(201)
    expect(executionContext.waitUntil).toHaveBeenCalledOnce()
    await Promise.all(pending)
    expect(mocks.deliver).toHaveBeenCalledWith(env, 5)
  })

  it('keeps the canonical Website support success when immediate Telegram delivery fails', async () => {
    mocks.createSupport.mockResolvedValue({ reference: 'opaque', created: true })
    mocks.deliver.mockRejectedValueOnce(new Error('telegram unavailable'))
    const pending: Promise<unknown>[] = []
    const executionContext = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await postCustomerSupport(
      request('/api/customer/support', { category: 'order', message: 'Help', idempotencyKey: 'support_key_1234' }),
      env,
      executionContext,
    )
    expect(response.status).toBe(201)
    await expect(Promise.all(pending)).resolves.toBeDefined()
    expect(error.mock.calls.flat().join(' ')).not.toContain('telegram unavailable')
    error.mockRestore()
  })

  it('reads and mutates destination only for the verified session customer', async () => {
    mocks.getCountry.mockResolvedValue({ code: 'DZ', confirmed: true, providerSupported: true })
    expect((await getCustomerCountryHttp(new Request(`${origin}/api/customer/country`), env)).status).toBe(200)
    expect(mocks.getCountry).toHaveBeenCalledWith(71, env)
    mocks.updateCountry.mockResolvedValue({ code: 'FR', confirmed: true, providerSupported: true })
    const result = await postCustomerCountry(request('/api/customer/country', { countryCode: 'FR' }), env)
    expect(result.status).toBe(200)
    expect(mocks.updateCountry).toHaveBeenCalledWith(71, 'FR', env)
  })

  it('rejects malformed country updates and client-selected customer authority', async () => {
    for (const body of [{ countryCode: 'FRA' }, { countryCode: 'FR', userId: 999 }]) {
      expect((await postCustomerCountry(request('/api/customer/country', body), env)).status).toBe(400)
    }
    expect(mocks.updateCountry).not.toHaveBeenCalled()
  })
})
