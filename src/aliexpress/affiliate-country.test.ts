import { describe, expect, it } from 'vitest'
import { affiliateLinkBusinessParameters } from './affiliate-links'
import { affiliateProductDetailParameters } from './affiliate-products'

const env = { ALIEXPRESS_TRACKING_ID: 'bot' }

describe('country-aware authoritative affiliate parameters', () => {

  for (const country of [
    'DZ', 'BH', 'KM', 'DJ', 'EG', 'IQ', 'JO', 'KW', 'LB', 'LY', 'MR', 'MA', 'OM', 'PS', 'QA', 'SA', 'SO', 'SD', 'SY', 'TN', 'AE', 'YE',
    'FR', 'DE', 'ES', 'IT', 'PT', 'BE', 'NL', 'PL', 'AT', 'CH', 'SE', 'NO', 'DK', 'IE', 'GB',
  ]) {
    it(`passes ${country} unchanged to product validation and link generation`, () => {
      expect(affiliateProductDetailParameters('1005001234567890', env, country)).toEqual(expect.objectContaining({
        product_ids: '1005001234567890', country,
      }))
      expect(affiliateLinkBusinessParameters({
        promotionLinkType: 0,
        sourceValues: 'https://www.aliexpress.com/item/1005001234567890.html',
        trackingId: 'bot',
        shipToCountry: country,
      })).toEqual(expect.objectContaining({ ship_to_country: country }))
    })
  }

  it('rejects malformed country input rather than constructing provider parameters', () => {
    expect(affiliateProductDetailParameters('1005001234567890', env, 'FRA')).toBeNull()
  })
})
