import { beforeEach, describe, expect, it, vi } from 'vitest'

const call = vi.hoisted(() => vi.fn())
vi.mock('./client', async (original) => ({ ...await original<typeof import('./client')>(), callAliExpress: call }))
import { fetchFeaturedPromoProducts, fetchFeaturedPromotions, featuredPromoPageParameters, parseFeaturedPromoInput, parseFeaturedPromoItems, parseFeaturedPromotions } from './featured-promo'

const input = { promotionName: '11.11', categoryId: '12', country: 'DZ', currency: 'USD', language: 'EN', sort: 'volumeDesc', pageCount: 2, pageSize: 50 }

describe('AliExpress Featured Promo fetch', () => {
  beforeEach(() => call.mockReset())
  it('bounds page size and page count and serializes the documented request filters', () => {
    expect(parseFeaturedPromoInput(input)).toMatchObject({ pageCount: 2, pageSize: 50 })
    expect(parseFeaturedPromoInput({ ...input, pageSize: 51 })).toBeNull()
    expect(parseFeaturedPromoInput({ ...input, pageCount: 11 })).toBeNull()
    const parameters = featuredPromoPageParameters(parseFeaturedPromoInput(input)!, 2, 'track')
    expect(parameters).toMatchObject({ page_no: 2, page_size: 50, category_id: '12', promotion_name: '11.11', target_currency: 'USD', tracking_id: 'track', sort: 'volumeDesc' })
    expect(parameters.fields).toContain('product_main_image_url')
    expect(parameters.fields).toContain('product_small_image_urls')
  })

  it('uses the existing signed client and preserves the preferred promotion link exactly', async () => {
    call.mockResolvedValue({ httpStatus: 200, data: {
      aliexpress_affiliate_featuredpromo_products_get_response: { resp_result: { resp_code: 200, result: { products: { product: [
      { product_id: '1234567890', product_title: 'Watch', product_main_image_url: 'https://ae01.alicdn.com/kf/watch.jpg?token=exact%2Bvalue', target_sale_price: '9.90', target_original_price: '19.90', promotion_link: 'https://s.click.aliexpress.com/e/_abc?aff=x%2By', product_detail_url: 'https://www.aliexpress.com/item/1234567890.html', lastest_volume: '10', evaluate_rate: '4.8' },
      { product_id: '1234567891', product_title: 'Fallback', target_sale_price: '4.00', product_detail_url: 'https://www.aliexpress.com/item/1234567891.html' },
    ] } } } },
    } })
    const parsed = parseFeaturedPromoInput(input)!
    const result = await fetchFeaturedPromoProducts(parsed, { ALIEXPRESS_TRACKING_ID: 'track' })
    expect(call).toHaveBeenCalledTimes(2)
    expect(call).toHaveBeenCalledWith('aliexpress.affiliate.featuredpromo.products.get', expect.objectContaining({ page_no: 1, page_size: 50, target_currency: 'USD', tracking_id: 'track', category_id: '12', promotion_name: '11.11' }), expect.anything(), { retryTransientRead: true })
    expect(result.items[0]).toMatchObject({ destinationUrl: 'https://s.click.aliexpress.com/e/_abc?aff=x%2By', image: 'https://ae01.alicdn.com/kf/watch.jpg?token=exact%2Bvalue', salePrice: '9.90', priceCurrency: 'USD', providerProductId: '1234567890' })
    expect(result.imageDiagnostics).toEqual([
      { providerProductId: '1234567890', mainImagePresent: true, mainImageLocation: { scheme: 'https', hostname: 'ae01.alicdn.com' }, smallImageCount: 0, smallImageSchemes: [], smallImageHostCounts: [], selectedApprovedImageUrl: 'https://ae01.alicdn.com/kf/watch.jpg' },
      { providerProductId: '1234567891', mainImagePresent: false, mainImageLocation: { scheme: 'missing', hostname: null }, smallImageCount: 0, smallImageSchemes: [], smallImageHostCounts: [], selectedApprovedImageUrl: null },
    ])
    expect(result.items[1]?.destinationUrl).toBe('https://www.aliexpress.com/item/1234567891.html')
    expect(parseFeaturedPromoItems(result.items)).toEqual(result.items)
    expect(parseFeaturedPromoItems([{ ...result.items[0], image: 'https://evil.example/x.png' }])).toBeNull()
  })

  it('reports only safe scheme and hostname diagnostics for rejected provider formats', async () => {
    call.mockResolvedValue({ httpStatus: 200, data: {
      aliexpress_affiliate_featuredpromo_products_get_response: { resp_result: { resp_code: 200, result: { products: { product: [{
        product_id: '1005005961780007', product_title: 'Provider item', target_sale_price: '9.90',
        product_detail_url: 'https://www.aliexpress.com/item/1005005961780007.html',
        product_main_image_url: '//ae01.alicdn.com/kf/main.jpg?private=do-not-log',
        product_small_image_urls: { string: [
          'https://cdn.example.invalid/a.jpg?secret=do-not-log',
          '//ae01.alicdn.com/kf/b.jpg?secret=do-not-log',
          'javascript:alert(1)',
        ] },
      }] } } } },
    } })
    const result = await fetchFeaturedPromoProducts({ ...parseFeaturedPromoInput(input)!, pageCount: 1 }, {})
    expect(result.items[0]?.image).toBeNull()
    expect(result.imageDiagnostics[0]).toMatchObject({
      mainImageLocation: { scheme: 'protocol-relative', hostname: 'ae01.alicdn.com' },
      smallImageSchemes: ['https', 'javascript', 'protocol-relative'],
      smallImageHostCounts: [
        { hostname: 'ae01.alicdn.com', count: 1 },
        { hostname: 'cdn.example.invalid', count: 1 },
      ],
    })
    expect(JSON.stringify(result.imageDiagnostics)).not.toContain('do-not-log')
    expect(JSON.stringify(result.imageDiagnostics)).not.toContain('/kf/')
  })

  it.each(['ae01.alicdn.com', 'ae-pic-a1.aliexpress-media.com'])('selects the main image or first approved small fallback from %s', async host => {
    call.mockResolvedValue({ httpStatus: 200, data: {
      aliexpress_affiliate_featuredpromo_products_get_response: { resp_result: { resp_code: 200, result: { products: { product: [
        { product_id: '1234567890', product_title: 'Watch', product_main_image_url: `https://${host}/kf/example.jpg`, product_small_image_urls: { string: [`https://${host}/kf/other.jpg`] }, target_sale_price: '9.90', product_detail_url: 'https://www.aliexpress.com/item/1234567890.html' },
        { product_id: '1234567891', product_title: 'Earbuds', product_main_image_url: 'https://evil.example/main.jpg', product_small_image_urls: { string: ['https://evil.example/a.jpg', `https://${host}/kf/fallback.webp`] }, target_sale_price: '8.90', product_detail_url: 'https://www.aliexpress.com/item/1234567891.html' },
        { product_id: '1234567892', product_title: 'No approved image', product_main_image_url: 'https://evil.example/a.jpg', product_small_image_urls: { string: ['https://evil.example/b.jpg'] }, target_sale_price: '7.90', product_detail_url: 'https://www.aliexpress.com/item/1234567892.html' },
      ] } } } },
    } })
    const result = await fetchFeaturedPromoProducts({ ...parseFeaturedPromoInput(input)!, pageCount: 1 }, {})
    expect(result.items.map(item => item.image)).toEqual([
      `https://${host}/kf/example.jpg`,
      `https://${host}/kf/fallback.webp`,
      null,
    ])
    expect(result.imageDiagnostics.map(item => [item.mainImagePresent, item.smallImageCount, item.selectedApprovedImageUrl])).toEqual([
      [true, 1, `https://${host}/kf/example.jpg`],
      [true, 2, `https://${host}/kf/fallback.webp`],
      [true, 1, null],
    ])
    expect(parseFeaturedPromoItems(result.items)).toEqual(result.items)
    expect(parseFeaturedPromoItems([{ ...result.items[0], image: 'https://ae01.alicdn.com:8443/kf/example.jpg' }])).toBeNull()
  })

  it('discovers the provider Featured Promotions using the existing client and maps only provider fields', async () => {
    call.mockResolvedValue({
      httpStatus: 200,
      data: {
        aliexpress_affiliate_featuredpromo_get_response: {
          resp_result: {
            resp_code: 200,
            result: {
              current_record_count: 2,
              promos: { promo: [
                { promo_name: 'Promo A', promo_desc: 'Description A', product_num: 100 },
                { promo_name: 'Promo B', promo_desc: 'Description B', product_num: '200' },
              ] },
            },
          },
        },
      },
    })
    const result = await fetchFeaturedPromotions({ ALIEXPRESS_TRACKING_ID: 'track' })
    expect(call).toHaveBeenCalledOnce()
    expect(call).toHaveBeenCalledWith('aliexpress.affiliate.featuredpromo.get', { tracking_id: 'track' }, expect.anything(), { retryTransientRead: true })
    expect(result).toMatchObject({ ok: true, providerResponseCode: '200', promotions: [
      { promoName: 'Promo A', promoDescription: 'Description A', productCount: 100 },
      { promoName: 'Promo B', promoDescription: 'Description B', productCount: 200 },
    ] })
  })

  it('accepts an empty promotions list, preserves exact promo_name pass-through, and rejects malformed provider data', async () => {
    expect(parseFeaturedPromotions({ aliexpress_affiliate_featuredpromo_get_response: {
      resp_result: { resp_code: 200, result: { current_record_count: 0, promos: { promo: [] } } },
    } })).toEqual({ promotions: [], providerResponseCode: '200', requestId: null })
    const exactName = 'Promo A  '
    expect(parseFeaturedPromoInput({ ...input, promotionName: exactName })?.promotionName).toBe(exactName)
    expect(featuredPromoPageParameters(parseFeaturedPromoInput({ ...input, promotionName: exactName })!, 1, 'track').promotion_name).toBe(exactName)
    expect(() => parseFeaturedPromotions({})).toThrow(/unexpected Featured Promo response/)
    expect(() => parseFeaturedPromotions({ aliexpress_affiliate_featuredpromo_get_response: {
      resp_result: { resp_code: 200, result: { promos: { promo: [{ promo_name: 'Bad', product_num: -1 }] } } },
    } })).toThrow(/unexpected Featured Promo response/)
  })

  it('normalizes a single provider promo object and returns a safe empty result for explicit No Data', () => {
    expect(parseFeaturedPromotions({ aliexpress_affiliate_featuredpromo_get_response: {
      request_id: 'provider-request-1',
      resp_result: { resp_code: '200', result: { current_record_count: '1', promos: { promo: {
        promo_name: 'Singles Day', promo_desc: 'Provider description', product_num: '1234',
      } } } },
    } })).toEqual({ promotions: [{ promoName: 'Singles Day', promoDescription: 'Provider description', productCount: 1234 }], providerResponseCode: '200', requestId: 'provider-request-1' })
    expect(parseFeaturedPromotions({ error_response: { code: 'NO_DATA', msg: 'No Data' }, request_id: 'request-empty' })).toEqual({ promotions: [], providerResponseCode: 'NO_DATA', requestId: 'request-empty' })
    expect(parseFeaturedPromotions({ aliexpress_affiliate_featuredpromo_get_response: {
      resp_result: { resp_code: '200', resp_msg: 'No Data' },
    } })).toEqual({ promotions: [], providerResponseCode: '200', requestId: null })
  })

  it('returns provider failure code/message safely and maps provider transport errors', async () => {
    call.mockResolvedValue({ httpStatus: 200, data: { aliexpress_affiliate_featuredpromo_get_response: {
      request_id: 'request-denied', resp_result: { resp_code: '12345', resp_msg: 'Permission denied', result: {} },
    } } })
    expect(await fetchFeaturedPromotions({})).toMatchObject({ ok: false, error: {
      stage: 'provider_response', code: 'featured_promo_provider_rejected', providerResponseCode: '12345',
      providerResponseMessage: 'Permission denied', requestId: 'request-denied',
      message: 'AliExpress Featured Promotions request failed: provider code 12345 — Permission denied',
    } })
    call.mockRejectedValueOnce(new Error('opaque internal failure'))
    expect(await fetchFeaturedPromotions({})).toMatchObject({ ok: false, error: {
      stage: 'aliExpress_client', code: 'provider_error', message: 'Unable to reach AliExpress. Try again.',
      providerResponseCode: null, providerResponseMessage: null, requestId: null,
    } })
  })

  it('redacts credential-like values from provider messages before returning or logging diagnostics', async () => {
    call.mockResolvedValueOnce({ httpStatus: 200, data: { error_response: {
      code: '12345', msg: 'Rejected request ("app_secret":"do-not-leak", access_token=do-not-leak-either)',
    } } })
    const result = await fetchFeaturedPromotions({})
    expect(result).toMatchObject({ ok: false, error: { providerResponseCode: '12345' } })
    if (result.ok) throw new Error('Expected provider failure')
    expect(result.error.providerResponseMessage).not.toContain('do-not-leak')
    expect(result.error.message).not.toContain('do-not-leak')
  })
})
