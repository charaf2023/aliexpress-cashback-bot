import { describe, expect, it } from 'vitest'
import { renderPromotionsHome, renderDealsPage } from './customer-promotions'
import { promotionPreviewData } from './customer-preview-fixtures'

describe('signed-in promotional Home', () => {
  it('renders a truthful fallback without fake products, coupons or prices in all locales', () => {
    for (const locale of ['en','ar','fr'] as const) {
      const html = renderPromotionsHome(locale, { generatedAt: '2026-10-15T00:00:00.000Z', campaign: null })
      expect(html).toContain('href="/app/shop"')
      expect(html).not.toMatch(/coupon-count|promo-product-cta|USD \$/)
    }
  })
  it('keeps USD prices, coupons, first-party images, canonical product-click input and accessible controls', () => {
    const local = { en: 'Deal', ar: 'عرض', fr: 'Offre' }
    const html = renderPromotionsHome('en', { generatedAt: '2026-11-11T00:00:00.000Z', campaign: { content: {
      hero: { title: local, subtitle: local, eyebrow: local, ctaText: local, ctaPath: '/app/shop', backgroundImage: null, foregroundImage: null, couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 },
      products: [{ title: local, description: local, image: '/assets/cashly-mascot-medium.webp', oldPriceUsd: '79.00', newPriceUsd: '34.90', aliExpressProductUrl: 'https://www.aliexpress.com/item/1005000000000000.html', badge: null, categoryKeys: ['phones'], coupons: [{ code: 'SAVE5', label: 'Save five', minimumSpendUsd: null, expiresAt: null }] }],
      categories: [{ key: 'phones', name: local, image: null }], tiles: [], activeCouponCount: 1,
    } } })
    expect(html).toContain('USD $79.00')
    expect(html).toContain('USD $34.90')
    expect(html).toContain('1 coupons available')
    expect(html).toContain('data-featured-product="https://www.aliexpress.com/item/1005000000000000.html"')
    expect(html).toContain('href="/app/deals?category=phones"')
    expect(html).toContain('loading="lazy"')
    expect(html).not.toMatch(/DZD|affiliate|reconciliation/i)
  })
  it('escapes untrusted Admin presentation text instead of injecting markup', () => {
    const unsafe = { en: '<img src=x onerror=alert(1)>', ar: 'عرض', fr: 'Offre' }
    const html = renderPromotionsHome('en', { generatedAt: '2026-11-11T00:00:00.000Z', campaign: { content: {
      hero: { title: unsafe, subtitle: unsafe, eyebrow: unsafe, ctaText: unsafe, ctaPath: '/app/shop', backgroundImage: null, foregroundImage: null, couponSummary: false, autoplay: false, autoplayIntervalSeconds: 5 },
      products: [], categories: [], tiles: [], activeCouponCount: 0,
    } } })
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
  })
  it('shows four functional carousel position controls and an all-deals route for multiple featured items', () => {
    const fixture = promotionPreviewData('/app')
    const html = renderPromotionsHome('ar', fixture as Parameters<typeof renderPromotionsHome>[1])
    expect(html.match(/data-promo-dot=/g)).toHaveLength(4)
    expect(html).toContain('href="/app/deals"')
    expect(html).toContain('/assets/cashly-1111-hero.webp')
    expect(html).toContain('cashly-promo-coupons.webp')
    expect(html).not.toMatch(/DZD|ROAS|CAC/)
  })
  it('uses the same active products for searchable category-filtered all-deals presentation', () => {
    const fixture = promotionPreviewData('/app/deals')
    const html = renderDealsPage('en', fixture as Parameters<typeof renderDealsPage>[1])
    expect(html).toContain('data-deals-search')
    expect(html).toContain('data-deals-category')
    expect(html).toContain('data-deals-sort')
    expect(html).toContain('data-deal-item')
    expect(html).toContain('USD $34.90')
    expect(html).not.toContain('data-featured-product=')
    expect(html.match(/data-deal-item/g)).toHaveLength(12)
  })
  it('marks Owner preview clearly and never gives demo cards a shopping-offer action', () => {
    const fixture = promotionPreviewData('/app') as Parameters<typeof renderPromotionsHome>[1]
    const preview = { ...fixture, preview: true, campaign: fixture.campaign && { content: {
      ...fixture.campaign.content,
      products: fixture.campaign.content.products.map(product => ({ ...product, demo: true, aliExpressProductUrl: null })),
    } } }
    const home = renderPromotionsHome('en', preview)
    const deals = renderDealsPage('en', preview)
    expect(home).toContain('Owner Preview · Unpublished content')
    expect(home).toContain('shopping disabled')
    expect(home).not.toContain('data-featured-product=')
    expect(deals).toContain('data-deals-search')
    expect(deals).toContain('data-deals-category')
    expect(deals).toContain('data-deals-sort')
    expect(deals).not.toContain('data-featured-product=')
  })
  it('uses the requested localized Owner Preview notice and omits it from normal customers', () => {
    const fixture = promotionPreviewData('/app') as Parameters<typeof renderPromotionsHome>[1]
    const preview = { ...fixture, preview: true }
    expect(renderPromotionsHome('en', preview)).toContain('Owner Preview · Unpublished content')
    expect(renderPromotionsHome('ar', preview)).toContain('معاينة المالك · محتوى غير منشور')
    expect(renderPromotionsHome('fr', preview)).toContain('Aperçu propriétaire · contenu non publié')
    expect(renderPromotionsHome('en', { ...fixture, preview: false })).not.toContain('Owner Preview')
  })
})
