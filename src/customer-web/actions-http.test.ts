import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveMutation: vi.fn(), resolveSession: vi.fn(), shop: vi.fn(), order: vi.fn(),
  options: vi.fn(), withdrawal: vi.fn(), locale: vi.fn(), listSupport: vi.fn(),
  getSupport: vi.fn(), createSupport: vi.fn(), replySupport: vi.fn(),
  replacementOptions: vi.fn(), replacement: vi.fn(),
}))

vi.mock('../auth/http', () => ({
  resolveCustomerMutation: mocks.resolveMutation,
  resolveCustomerSession: mocks.resolveSession,
}))
vi.mock('./actions', () => ({
  createCustomerShoppingOffers: mocks.shop,
  getCustomerOrderDetail: mocks.order,
  getCustomerWithdrawalOptions: mocks.options,
  submitCustomerWithdrawal: mocks.withdrawal,
  getCustomerReplacementOptions: mocks.replacementOptions,
  submitCustomerReplacement: mocks.replacement,
  updateCustomerLocale: mocks.locale,
  listCustomerWebSupport: mocks.listSupport,
  getCustomerWebSupport: mocks.getSupport,
  createCustomerWebSupport: mocks.createSupport,
  replyCustomerWebSupport: mocks.replySupport,
}))

import {
  getCustomerOrderDetailHttp,
  getCustomerReplacementOptionsHttp,
  postCustomerLocale,
  postCustomerShop,
  postCustomerReplacement,
  postCustomerSupport,
  postCustomerWithdrawal,
} from './actions-http'

const origin = 'https://cashly.example'
const env = { DATABASE_URL: 'unused', CASHLY_WEB_ORIGIN: origin } as never
const session = { ok: true, session: { userId: 71, locale: 'ar' } }
const request = (path: string, body: object) => new Request(`${origin}${path}`, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
})

describe('C2 customer action HTTP boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveMutation.mockResolvedValue(session)
    mocks.resolveSession.mockResolvedValue(session)
  })

  it('fails closed before shopping when the session or CSRF boundary rejects', async () => {
    mocks.resolveMutation.mockResolvedValue({ ok: false, error: 'invalid_csrf' })
    const result = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(result.status).toBe(403)
    expect(mocks.shop).not.toHaveBeenCalled()
  })

  it('derives tracked-shopping customer authority only from the session', async () => {
    mocks.shop.mockResolvedValue([{ key: 'standard', label: 'Standard', url: 'https://s.click.aliexpress.com/example' }])
    const result = await postCustomerShop(request('/api/customer/shop', { productUrl: 'https://www.aliexpress.com/item/1.html' }), env)
    expect(result.status).toBe(200)
    expect(mocks.shop).toHaveBeenCalledWith(71, 'https://www.aliexpress.com/item/1.html', env)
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

  it('lists replacement requests only for the verified session customer', async () => {
    mocks.replacementOptions.mockResolvedValue({ requests: [], methods: [] })
    const result = await getCustomerReplacementOptionsHttp(new Request(`${origin}/api/customer/replacements`), env)
    expect(result.status).toBe(200)
    expect(mocks.replacementOptions).toHaveBeenCalledWith(71, env)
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
})
