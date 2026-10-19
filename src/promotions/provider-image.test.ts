import { describe, expect, it } from 'vitest'
import { approvedPromotionProviderImage, PROMOTION_PROVIDER_IMAGE_HOSTS } from './provider-image'
import { firstPartyPromoImage } from './model'

describe('approved promotion provider images', () => {
  it.each(PROMOTION_PROVIDER_IMAGE_HOSTS)('preserves HTTPS image URLs on %s in fetch and persistence validation', host => {
    const image = `https://${host}/kf/example.jpg?width=800&token=exact%2Bvalue`
    expect(approvedPromotionProviderImage(image)).toBe(image)
    expect(firstPartyPromoImage(image)).toBe(image)
  })

  it.each([
    'http://ae-pic-a1.aliexpress-media.com/kf/example.jpg',
    '//ae-pic-a1.aliexpress-media.com/kf/example.jpg',
    'https://ae-pic-a1.aliexpress-media.com.evil.com/x.jpg',
    'https://evil-ae-pic-a1.aliexpress-media.com/x.jpg',
    'https://ae01.alicdn.com.evil.com/x.jpg',
    'https://ae-pic-a2.aliexpress-media.com/x.jpg',
    'https://ae02.alicdn.com/x.jpg',
    'https://evil.com/x.jpg',
    'https://ae-pic-a1.aliexpress-media.com:8443/x.jpg',
    'https://user:password@ae-pic-a1.aliexpress-media.com/x.jpg',
    'javascript:alert(1)',
    'data:image/png;base64,AA==',
    'file:///image.jpg',
    'not a URL',
  ])('rejects unsupported provider image %s', image => {
    expect(approvedPromotionProviderImage(image)).toBeNull()
    expect(firstPartyPromoImage(image)).toBeUndefined()
  })
})
