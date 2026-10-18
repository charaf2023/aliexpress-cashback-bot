import { describe, expect, it } from 'vitest'
import { activePromotionContent, firstPartyPromoImage, parsePromotionCampaignInput, parsePromotionContent, previewPromotionContent, promoCtaPath, promoDiscountPercent, promotionCampaignReadinessIssues, promotionProductReadinessIssues, publishedPromotionProductCount, setPromotionProductsPublished, usdPromoPrice, validatePublishedPromotionContent } from './model'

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
  it('preserves approved AliExpress destinations exactly and keeps unsupported input visible for correction', () => {
    const direct = 'https://www.aliexpress.com/item/1005001234567890.html?spm=tracked&aff_fcid=OwnerValue'
    const short = 'https://a.aliexpress.com/_AbCdEf?aff_fcid=tracked'
    const affiliate = 'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=tracked&aff_fsk=KeepThis'
    const parsed = parsePromotionContent({ ...content(), products: [
      product({ id: 'direct-url', aliExpressProductUrl: `  ${direct}  ` }),
      product({ id: 'short-url', aliExpressProductUrl: short }),
      product({ id: 'affiliate-url', aliExpressProductUrl: affiliate }),
      product({ id: 'foreign-url', aliExpressProductUrl: 'https://example.com/item/1005001234567890.html' }),
      product({ id: 'script-url', aliExpressProductUrl: 'javascript:alert(1)' }),
      product({ id: 'malformed-url', aliExpressProductUrl: 'https://[malformed' }),
    ] })!
    expect(parsed.products.map(item => item.aliExpressProductUrl)).toEqual([
      direct,
      short,
      affiliate,
      'https://example.com/item/1005001234567890.html',
      'javascript:alert(1)',
      'https://[malformed',
    ])
    expect(promotionProductReadinessIssues(parsed.products[0])).toEqual([])
    expect(promotionProductReadinessIssues(parsed.products[1])).toEqual([])
    expect(promotionProductReadinessIssues(parsed.products[2])).toEqual([])
    expect(promotionProductReadinessIssues(parsed.products[3]).map(issue => issue.code)).toContain('invalid_destination')
    expect(promotionProductReadinessIssues(parsed.products[4]).map(issue => issue.code)).toContain('invalid_destination')
    expect(promotionProductReadinessIssues(parsed.products[5]).map(issue => issue.code)).toContain('invalid_destination')
    expect(promotionProductReadinessIssues(parsed.products[0]).some(issue => issue.code === 'invalid_destination')).toBe(false)
    const reread = parsePromotionContent(parsed)!
    expect(reread.products.map(item => item.aliExpressProductUrl)).toEqual(parsed.products.map(item => item.aliExpressProductUrl))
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
    const unsafeProductContent = parsePromotionContent({ ...content(), products: [product({ aliExpressProductUrl: 'https://evil.example/item/1005000000000000.html' })] })!
    expect(unsafeProductContent.products[0].aliExpressProductUrl).toBe('https://evil.example/item/1005000000000000.html')
    expect(activePromotionContent(unsafeProductContent, '2026-11-11T12:00:00.000Z').products).toHaveLength(0)
    expect(validatePublishedPromotionContent(unsafeProductContent)).toBe(false)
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
  it('ignores legacy product placement and schedule flags so Published is the sole item visibility state', () => {
    const parsed = parsePromotionContent({ ...content(), products: [
      product({ id: 'featured', featured: true, visibleInDeals: false, benefitLabel: local('Cashback available'), merchantTag: 'AliExpress' }),
      product({ id: 'listing', featured: false, visibleInDeals: true, coupons: [] }),
      product({ id: 'hidden', featured: false, visibleInDeals: false, coupons: [] }),
    ] })!
    const active = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(active.products).toHaveLength(3)
    expect(active.products[0]).not.toHaveProperty('featured')
    expect(active.products[0]).not.toHaveProperty('visibleInDeals')
    expect(active.products[0].benefitLabel?.en).toBe('Cashback available')
    expect(active.activeCouponCount).toBe(1)
  })
  it('keeps Draft content exclusively in the explicit preview reader and ignores unknown legacy fields', () => {
    const draft = product({ id: 'draft', published: false, aliExpressProductUrl: null, coupons: [] })
    const parsed = parsePromotionContent({ ...content(), products: [product({ retiredField: true }), draft] })!
    expect(parsed.products[0]).not.toHaveProperty('retiredField')
    expect(activePromotionContent(parsed, '2026-11-11T12:00:00.000Z').products).toHaveLength(1)
    const preview = previewPromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(preview.products).toHaveLength(2)
    const draftPreview = preview.products.find(item => item.published === false)!
    expect(draftPreview.aliExpressProductUrl).toBeNull()
    expect(draftPreview.published).toBe(false)
    expect(preview.categories[0].published).toBe(true)
    expect(preview.tiles[0].published).toBe(true)
    expect(firstPartyPromoImage('/media/promotions/123e4567-e89b-42d3-a456-426614174000.png')).toBe('/media/promotions/123e4567-e89b-42d3-a456-426614174000.png')
    expect(firstPartyPromoImage('/media/promotions/../secret.png')).toBeUndefined()
  })
  it('uses campaign/item publication as visibility and ignores legacy enabled and schedule metadata', () => {
    const draft = product({ id: 'unfinished', published: false, aliExpressProductUrl: '', enabled: false, startsAt: '2027-01-01T00:00:00.000Z' })
    const ready = product({ id: 'ready', enabled: false, startsAt: '2027-01-01T00:00:00.000Z', endsAt: '2027-01-02T00:00:00.000Z' })
    const parsed = parsePromotionContent({ ...content(), products: [draft, ready], categories: [{ ...content().categories[0], enabled: false }], tiles: [{ ...content().tiles[0], enabled: false }] })!
    expect(parsed.products[0].aliExpressProductUrl).toBeNull()
    const publicContent = activePromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(publicContent.products).toHaveLength(1)
    expect(publicContent.products[0].title.en).toBe('Phone')
    expect(publicContent.categories).toHaveLength(0)
    expect(publicContent.tiles).toHaveLength(0)
    const preview = previewPromotionContent(parsed, '2026-11-11T12:00:00.000Z')
    expect(preview.products).toHaveLength(2)
    expect(preview.categories).toHaveLength(1)
    expect(preview.tiles).toHaveLength(1)
    const publishedIncomplete = parsePromotionContent({ ...content(), products: [{ ...draft, published: true }] })!
    expect(publishedIncomplete.products[0].published).toBe(true)
    expect(activePromotionContent(publishedIncomplete, '2026-11-11T12:00:00.000Z').products).toHaveLength(0)
    expect(validatePublishedPromotionContent(publishedIncomplete)).toBe(false)
  })
  it('persists Published state independently from customer readiness and counts the same canonical state', () => {
    const products = Array.from({ length: 12 }, (_, index) => product({ id: `product-${index + 1}`, published: false, newPriceUsd: '', aliExpressProductUrl: null, coupons: [] }))
    const first = setPromotionProductsPublished(products, ['product-1'], true)
    expect(first[0].published).toBe(true)
    expect(first.slice(1).every((item) => !item.published)).toBe(true)
    expect(publishedPromotionProductCount(first)).toBe(1)
    const savedContent = parsePromotionContent({ ...content(), products: first })!
    expect(savedContent.products[0].published).toBe(true)
    expect(publishedPromotionProductCount(savedContent.products)).toBe(1)
    expect(previewPromotionContent(savedContent, '2026-11-11T12:00:00.000Z').products).toHaveLength(12)
    expect(activePromotionContent(savedContent, '2026-11-11T12:00:00.000Z').products).toHaveLength(0)
    expect(validatePublishedPromotionContent(savedContent)).toBe(false)
    const all = setPromotionProductsPublished(savedContent.products, savedContent.products.map((item) => item.id), true)
    expect(publishedPromotionProductCount(all)).toBe(12)
    const completed = parsePromotionContent({ ...content(), products: all.map((item) => ({ ...item, title: local('DEMO — Smart watch'), newPriceUsd: '34.90', aliExpressProductUrl: 'https://www.aliexpress.com/item/1005000000000000.html' })) })!
    expect(validatePublishedPromotionContent(completed)).toBe(true)
    expect(activePromotionContent(completed, '2026-11-11T12:00:00.000Z').products).toHaveLength(12)
  })
  it('campaign publishing validation ignores incomplete draft children but validates published children', () => {
    const parsed = parsePromotionContent({ ...content(), products: [
      product({ id: 'ready' }), product({ id: 'draft', published: false, newPriceUsd: '', aliExpressProductUrl: null }),
    ] })!
    expect(validatePublishedPromotionContent(parsed)).toBe(true)
    const invalidReady = parsePromotionContent({ ...content(), products: [product()] })!
    invalidReady.products[0].aliExpressProductUrl = null
    expect(validatePublishedPromotionContent(invalidReady)).toBe(false)
  })
  it('treats zero USD sale price as not customer-ready while retaining Published editorial state', () => {
    const parsed = parsePromotionContent({ ...content(), hero: { ...content().hero, backgroundImage: '/assets/cashly-1111-hero.webp' }, products: [product({ newPriceUsd: '0.00' })] })!
    expect(parsed.products[0].published).toBe(true)
    expect(promotionProductReadinessIssues(parsed.products[0])[0]).toMatchObject({ code: 'invalid_sale_price', message: expect.stringContaining('greater than $0.00 USD') })
    expect(activePromotionContent(parsed, '2026-11-11T12:00:00.000Z').products).toHaveLength(0)
    expect(validatePublishedPromotionContent(parsed)).toBe(false)
  })
  it('reports exact campaign blockers for hero and Published children but ignores incomplete Draft children', () => {
    const parsed = parsePromotionContent({ ...content(), products: [
      product({ id: 'published-invalid', newPriceUsd: '0.00', aliExpressProductUrl: null }),
      product({ id: 'draft-incomplete', published: false, newPriceUsd: '', aliExpressProductUrl: null }),
    ] })!
    const issues = promotionCampaignReadinessIssues({ campaignName: '11.11', enabled: true, startsAt: null, endsAt: null, content: parsed })
    expect(issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['hero_image_missing', 'invalid_sale_price', 'invalid_destination']))
    expect(issues.some(issue => issue.path.includes('draft-incomplete'))).toBe(false)
  })
})
