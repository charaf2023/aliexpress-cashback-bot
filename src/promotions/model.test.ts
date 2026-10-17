import { describe, expect, it } from 'vitest'
import { activePromotionContent, firstPartyPromoImage, parsePromotionCampaignInput, parsePromotionContent, promoCtaPath, promoDiscountPercent, usdPromoPrice } from './model'

const local = (text: string) => ({ ar: text, en: text, fr: text })
const product = (overrides: Record<string, unknown> = {}) => ({ id: 'phone', enabled: true, published: true, sortOrder: 1,
  image: '/assets/cashly-mascot-medium.webp', title: local('Phone'), description: local(''),
  oldPriceUsd: '79.00', newPriceUsd: '34.90', aliExpressProductUrl: 'https://www.aliexpress.com/item/1005000000000000.html',
  startsAt: null, endsAt: null, categoryKeys: ['phones'], badge: null, coupons: [
    { code: 'SAVE5', label: 'Save five', minimumSpendUsd: '30.00', expiresAt: null, enabled: true, sortOrder: 2 },
    { code: 'EXPIRED', label: 'Expired', minimumSpendUsd: null, expiresAt: '2026-01-01T00:00:00.000Z', enabled: true, sortOrder: 1 },
  ], ...overrides })
const content = () => ({ hero: { title: local('11.11 Deals'), subtitle: local('Through Cashly'), eyebrow: local('AliExpress through Cashly'),
  ctaText: local('Explore deals'), ctaPath: '/app/shop', backgroundImage: null, foregroundImage: '/assets/cashly-mascot-medium.webp',
  couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 }, products: [product()],
  categories: [{ key: 'phones', enabled: true, sortOrder: 1, name: local('Phones'), image: null }],
  tiles: [{ id: 'cashback', enabled: true, sortOrder: 1, title: local('Cashback'), subtitle: local('Shop through Cashly'), image: null, ctaText: local('Shop'), ctaPath: '/app/shop' }] })

describe('signed-in Home promotion boundaries', () => {
  it('accepts localized draft content and a strict UTC campaign schedule', () => {
    const input = parsePromotionCampaignInput({ id: null, expectedVersion: null, campaignName: '11.11', priority: 100,
      enabled: true, published: false, startsAt: '2026-11-11T00:00:00.000Z', endsAt: '2026-11-12T00:00:00.000Z', content: content() })
    expect(input?.content.products[0].newPriceUsd).toBe('34.90')
    expect(input?.content.products[0].aliExpressProductUrl).toContain('/item/1005000000000000.html')
    expect(parsePromotionCampaignInput({ ...input, startsAt: '2026-11-12T00:00:00.000Z', endsAt: '2026-11-11T00:00:00.000Z' })).toBeNull()
  })
  it('rejects unsafe links, untrusted images, invalid exact USD prices and oversized coupons', () => {
    expect(firstPartyPromoImage('https://tracker.example/pixel')).toBeUndefined()
    expect(firstPartyPromoImage('/assets/../secret.svg')).toBeUndefined()
    expect(promoCtaPath('javascript:alert(1)')).toBeNull()
    expect(promoCtaPath('//evil.example')).toBeNull()
    expect(promoCtaPath('/app/deals')).toBe('/app/deals')
    expect(promoCtaPath('/how-it-works')).toBe('/how-it-works')
    expect(usdPromoPrice('-1')).toBeNull()
    expect(usdPromoPrice('1.999')).toBeNull()
    expect(usdPromoPrice('100000000')).toBeNull()
    expect(parsePromotionContent({ ...content(), products: [product({ aliExpressProductUrl: 'https://evil.example/item/1005000000000000.html' })] })).toBeNull()
    expect(parsePromotionContent({ ...content(), products: [product({ coupons: Array.from({ length: 4 }, (_, index) => ({ code: `C${index}`, label: 'Coupon', minimumSpendUsd: null, expiresAt: null, enabled: true, sortOrder: index })) })] })).toBeNull()
    expect(parsePromotionContent({ ...content(), products: [product({ merchantTag: '<script>' })] })).not.toBeNull()
    expect(parsePromotionContent({ ...content(), products: [product({ ctaText: local('') })] })).toBeNull()
    expect(parsePromotionContent({ ...content(), products: [product({ benefitLabel: local('7% cashback') })] })).toBeNull()
    expect(parsePromotionContent({ ...content(), products: [product({ badge: '-70%', oldPriceUsd: null })] })).toBeNull()
  })
  it('returns only active, published presentation fields and a real coupon count', () => {
    const parsed = parsePromotionContent({ ...content(), products: [product(), product({ id: 'draft', published: false, coupons: [] })] })!
    const active = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(active.products).toHaveLength(1)
    expect(active.products[0].coupons.map(coupon => coupon.code)).toEqual(['SAVE5'])
    expect(active.activeCouponCount).toBe(1)
    expect(JSON.stringify(active)).not.toMatch(/"enabled"|"published"|"sortOrder"|"startsAt"|"id"/)
    expect(promoDiscountPercent('79.00', '34.90')).toBe(55)
    expect(promoDiscountPercent('20.00', '30.00')).toBeNull()
  })
  it('preserves legacy product visibility defaults and exposes only active curated display fields', () => {
    const parsed = parsePromotionContent({ ...content(), products: [
      product({ id: 'featured', featured: true, visibleInDeals: false, benefitLabel: local('Cashback available'), merchantTag: 'AliExpress' }),
      product({ id: 'listing', featured: false, visibleInDeals: true, coupons: [] }),
      product({ id: 'hidden', featured: false, visibleInDeals: false, coupons: [] }),
    ] })!
    const active = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(active.products).toHaveLength(2)
    expect(active.products.map(item => [item.featured, item.visibleInDeals])).toEqual([[true,false],[false,true]])
    expect(active.products[0].benefitLabel?.en).toBe('Cashback available')
    expect(active.activeCouponCount).toBe(1)
  })
  it('keeps demo records draft-only and keeps categories and tiles independent of products', () => {
    const demo = product({ id: 'demo', demo: true, published: false, aliExpressProductUrl: null, coupons: [] })
    const parsed = parsePromotionContent({ ...content(), products: [demo] })!
    expect(parsed.products[0].demo).toBe(true)
    expect(parsePromotionContent({ ...content(), products: [{ ...demo, published: true }] })).toBeNull()
    const publicContent = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(publicContent.products).toHaveLength(0)
    expect(publicContent.categories).toHaveLength(1)
    expect(publicContent.tiles).toHaveLength(1)
    const preview = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z', true)
    expect(preview.products).toHaveLength(1)
    expect(preview.products[0].aliExpressProductUrl).toBeNull()
    expect(firstPartyPromoImage('/media/promotions/123e4567-e89b-42d3-a456-426614174000.png')).toBe('/media/promotions/123e4567-e89b-42d3-a456-426614174000.png')
    expect(firstPartyPromoImage('/media/promotions/../secret.png')).toBeUndefined()
  })
  it('allows incomplete real drafts but only exposes published, enabled, scheduled products publicly', () => {
    const draft = product({ id: 'unfinished', published: false, aliExpressProductUrl: '', enabled: false, startsAt: '2027-01-01T00:00:00.000Z' })
    const parsed = parsePromotionContent({ ...content(), products: [draft], categories: [{ ...content().categories[0], enabled: false }], tiles: [{ ...content().tiles[0], enabled: false }] })!
    expect(parsed.products[0].aliExpressProductUrl).toBeNull()
    expect(activePromotionContent(parsed, '2026-11-11T12:00:00.000Z').products).toHaveLength(0)
    const preview = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z', true)
    expect(preview.products).toHaveLength(1)
    expect(preview.categories).toHaveLength(1)
    expect(preview.tiles).toHaveLength(1)
    expect(parsePromotionContent({ ...content(), products: [{ ...draft, published: true }] })).toBeNull()
  })
})
