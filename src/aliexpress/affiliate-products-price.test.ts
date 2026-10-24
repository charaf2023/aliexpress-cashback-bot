import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkAffiliateEligibility, parseOrdinaryCommissionRateBps } from './affiliate-products'
import { callAliExpressDirect, type AliExpressEnv } from './client'
import type { AliExpressControllerRequest, AliExpressControllerResponse } from './resilience'

afterEach(() => vi.unstubAllGlobals())

describe('customer-safe product detail price', () => {
  it.each([
    ['12.50', 'USD', '12.50'],
    ['12.50', 'EUR', null],
    ['<script>', 'USD', null],
    ['0', 'USD', null],
  ])('returns only validated USD price for %s %s', async (price, currency, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      aliexpress_affiliate_productdetail_get_response: { resp_result: {
        resp_code: 200, result: { products: { product: [{ product_id: '1005001234567890',
          target_sale_price: price, target_sale_price_currency: currency,
          commission_rate: '8%', hot_product_commission_rate: '60%' }] } },
      } },
    })))
    const env = { ALIEXPRESS_APP_KEY: 'test-key', ALIEXPRESS_APP_SECRET: 'test-secret' }
    const controller = { getByName: () => ({ call: async (request: AliExpressControllerRequest): Promise<AliExpressControllerResponse> => ({
      ok: true, result: await callAliExpressDirect(request.method, request.businessParameters, env),
      meta: { attempts: 1, cache: 'none', singleFlightJoined: false, queueDelayMs: 0 },
    }) }) } as unknown as NonNullable<AliExpressEnv['ALIEXPRESS_PROVIDER_CONTROLLER']>
    const result = await checkAffiliateEligibility('1005001234567890', { ...env, ALIEXPRESS_PROVIDER_CONTROLLER: controller }, 'DZ')
    expect(result).toEqual({ kind: 'eligible', productId: '1005001234567890', indicativePriceUsd: expected, ordinaryCommissionRateBps: 800 })
  })

  it('requires documented percent syntax and rejects ambiguous or malformed rates', () => {
    expect(parseOrdinaryCommissionRateBps('10%')).toBe(1000)
    expect(parseOrdinaryCommissionRateBps('3.5%')).toBe(350)
    expect(parseOrdinaryCommissionRateBps('0.10')).toBeNull()
    expect(parseOrdinaryCommissionRateBps('10')).toBeNull()
    expect(parseOrdinaryCommissionRateBps('101%')).toBeNull()
    expect(parseOrdinaryCommissionRateBps('3.555%')).toBeNull()
  })
})
