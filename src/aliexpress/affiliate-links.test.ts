import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AffiliateLinkGenerationError,
  SmartAffiliateLinkError,
  generateAffiliateLink,
  generateSmartAffiliateOffers,
} from './affiliate-links'
import {
  callAliExpressDirect,
  type AliExpressEnv,
} from './client'
import type {
  AliExpressControllerRequest,
  AliExpressControllerResponse,
} from './resilience'

const directEnv = {
  ALIEXPRESS_APP_KEY: 'test-key',
  ALIEXPRESS_APP_SECRET: 'test-secret',
  ALIEXPRESS_TRACKING_ID: 'bot',
}

const testController = {
  getByName: () => ({
    call: async (request: AliExpressControllerRequest): Promise<AliExpressControllerResponse> => ({
      ok: true,
      result: await callAliExpressDirect(
        request.method,
        request.businessParameters,
        directEnv,
      ),
      meta: { attempts: 1, cache: 'none', singleFlightJoined: false, queueDelayMs: 0 },
    }),
  }),
} as unknown as NonNullable<AliExpressEnv['ALIEXPRESS_PROVIDER_CONTROLLER']>

const env: AliExpressEnv = {
  ...directEnv,
  ALIEXPRESS_PROVIDER_CONTROLLER: testController,
}

function response(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('exact-product affiliate link safety', () => {
  it('keeps all offer variants on the exact requested product', async () => {
    const productId = '1005001234567890'
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ''))
      if (body.get('method') === 'aliexpress.affiliate.productdetail.get') {
        return response({
          aliexpress_affiliate_productdetail_get_response: {
            resp_result: {
              resp_code: 200,
              result: { current_record_count: 1, products: { product: [{ product_id: productId }] } },
            },
          },
        })
      }
      const source = body.get('source_values') ?? ''
      return response({
        aliexpress_affiliate_link_generate_response: {
          resp_result: {
            resp_code: 200,
            result: {
              promotion_links: {
                promotion_link: [{
                  source_value: source,
                  promotion_link: `https://s.click.aliexpress.com/e/${encodeURIComponent(source)}`,
                }],
              },
            },
          },
        },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const offers = await generateSmartAffiliateOffers(
      `https://www.aliexpress.com/item/${productId}.html`, env, 'FR',
    )
    expect(offers).toHaveLength(3)
    expect(offers.every((offer) => offer.sourceValue?.includes(`/item/${productId}.html`))).toBe(true)
    expect(offers.every((offer) => offer.shipToCountry === 'FR')).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('fails safely when link.generate returns no usable promotion link', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      aliexpress_affiliate_link_generate_response: {
        resp_result: { resp_code: 200, result: { promotion_links: {} } },
      },
    })))
    await expect(generateAffiliateLink(
      'https://www.aliexpress.com/item/1005001234567890.html', env, 'DZ',
    )).rejects.toMatchObject({ reason: 'missing_promotion_link' } satisfies Partial<AffiliateLinkGenerationError>)
  })

  it('never substitutes a recommendation when all exact-product variants fail', async () => {
    const productId = '1005001234567890'
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ''))
      if (body.get('method') === 'aliexpress.affiliate.productdetail.get') {
        return response({
          aliexpress_affiliate_productdetail_get_response: {
            resp_result: {
              resp_code: 200,
              result: { current_record_count: 1, products: { product: [{ product_id: productId }] } },
            },
          },
        })
      }
      return response({
        aliexpress_affiliate_link_generate_response: {
          resp_result: { resp_code: 200, result: { promotion_links: {} } },
        },
      })
    }))
    await expect(generateSmartAffiliateOffers(
      `https://www.aliexpress.com/item/${productId}.html`, env, 'DZ',
    )).rejects.toMatchObject({ reason: 'temporary_failure' } satisfies Partial<SmartAffiliateLinkError>)
  })
})
