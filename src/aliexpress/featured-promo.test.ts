import { beforeEach, describe, expect, it, vi } from 'vitest'

const call = vi.hoisted(() => vi.fn())
vi.mock('./client', async (original) => ({ ...await original<typeof import('./client')>(), callAliExpress: call }))
import { fetchFeaturedPromoProducts, featuredPromoPageParameters, parseFeaturedPromoInput, parseFeaturedPromoItems } from './featured-promo'

const input = { promotionName: '11.11', categoryId: '12', country: 'DZ', currency: 'USD', language: 'EN', sort: 'volumeDesc', pageCount: 2, pageSize: 50 }

describe('AliExpress Featured Promo fetch', () => {
  beforeEach(() => call.mockReset())
  it('bounds page size and page count and serializes the documented request filters', () => {
    expect(parseFeaturedPromoInput(input)).toMatchObject({ pageCount: 2, pageSize: 50 })
    expect(parseFeaturedPromoInput({ ...input, pageSize: 51 })).toBeNull()
    expect(parseFeaturedPromoInput({ ...input, pageCount: 11 })).toBeNull()
    expect(featuredPromoPageParameters(parseFeaturedPromoInput(input)!, 2, 'track')).toMatchObject({ page_no: 2, page_size: 50, category_id: '12', promotion_name: '11.11', target_currency: 'USD', tracking_id: 'track', sort: 'volumeDesc' })
  })

  it('uses the existing signed client and preserves the preferred promotion link exactly', async () => {
    call.mockResolvedValue({ httpStatus: 200, data: {
      aliexpress_affiliate_featuredpromo_products_get_response: { resp_result: { resp_code: 200, result: { products: { product: [
      { product_id: '1234567890', product_title: 'Watch', product_main_image_url: 'https://ae01.alicdn.com/kf/watch.jpg', target_sale_price: '9.90', target_original_price: '19.90', promotion_link: 'https://s.click.aliexpress.com/e/_abc?aff=x%2By', product_detail_url: 'https://www.aliexpress.com/item/1234567890.html', lastest_volume: '10', evaluate_rate: '4.8' },
      { product_id: '1234567891', product_title: 'Fallback', target_sale_price: '4.00', product_detail_url: 'https://www.aliexpress.com/item/1234567891.html' },
    ] } } } },
    } })
    const parsed = parseFeaturedPromoInput(input)!
    const result = await fetchFeaturedPromoProducts(parsed, { ALIEXPRESS_TRACKING_ID: 'track' })
    expect(call).toHaveBeenCalledTimes(2)
    expect(call).toHaveBeenCalledWith('aliexpress.affiliate.featuredpromo.products.get', expect.objectContaining({ page_no: 1, page_size: 50, target_currency: 'USD', tracking_id: 'track', category_id: '12' }), expect.anything(), { retryTransientRead: true })
    expect(result.items[0]).toMatchObject({ destinationUrl: 'https://s.click.aliexpress.com/e/_abc?aff=x%2By', image: 'https://ae01.alicdn.com/kf/watch.jpg', salePrice: '9.90', priceCurrency: 'USD', providerProductId: '1234567890' })
    expect(result.items[1]?.destinationUrl).toBe('https://www.aliexpress.com/item/1234567891.html')
    expect(parseFeaturedPromoItems(result.items)).toEqual(result.items)
    expect(parseFeaturedPromoItems([{ ...result.items[0], image: 'https://evil.example/x.png' }])).toBeNull()
  })
})
