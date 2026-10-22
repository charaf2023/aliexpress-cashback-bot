import { describe, expect, it } from 'vitest'
import { renderPromotionsHome, renderPromotionHeroHome, renderDealsPage } from './customer-promotions'
import { promotionPreviewData } from './customer-preview-fixtures'
import { customerAppEndpointFor } from './customer-app'
import { readFileSync } from 'node:fs'

describe('signed-in promotional Home', () => {
  it('renders a complete hero-only /app without product, category, or tile catalog markup', () => {
    const fixture = promotionPreviewData('/app') as Parameters<typeof renderPromotionsHome>[1]
    const hero = renderPromotionHeroHome('ar', { generatedAt: fixture.generatedAt, campaign: { content: { hero: fixture.campaign!.content.hero } } })
    expect(hero).toContain('promo-hero-background')
    expect(hero).toContain('href="/app/deals"')
    expect(hero).not.toContain('promo-product')
    expect(hero).not.toContain('promo-category')
    expect(hero).not.toContain('promo-tile')
    expect(customerAppEndpointFor('/app')).toBe('/api/customer/home-promotions')
    expect(customerAppEndpointFor('/app/deals')).toBe('/api/customer/deals')
    expect(customerAppEndpointFor('/app')).not.toContain('deals')
  })
  it('renders a truthful fallback without fake products, coupons or prices in all locales', () => {
    for (const locale of ['en','ar','fr'] as const) {
      const html = renderPromotionsHome(locale, { generatedAt: '2026-10-15T00:00:00.000Z', campaign: null })
      expect(html).toContain('href="/app/deals"')
      expect(html).not.toMatch(/coupon-count|promo-product-cta|USD \$/)
    }
  })
  it('keeps USD prices and coupon controls while linking directly to the exact approved destination', () => {
    const local = { en: 'Deal', ar: 'عرض', fr: 'Offre' }
    const html = renderPromotionsHome('en', { generatedAt: '2026-11-11T00:00:00.000Z', campaign: { content: {
      hero: { title: local, subtitle: local, eyebrow: local, ctaText: local, ctaPath: '/app/shop', backgroundImage: null, foregroundImage: null, couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 },
      products: [{ title: local, description: local, image: '/assets/cashly-mascot-medium.webp', oldPriceUsd: '79.00', newPriceUsd: '34.90', aliExpressProductUrl: 'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=keep&aff_fsk=keep-too', badge: null, categoryKeys: ['phones'], coupons: [{ code: 'SAVE5', label: 'Save five', minimumSpendUsd: null, expiresAt: null }] }],
      categories: [{ key: 'phones', name: local, image: null }], tiles: [], activeCouponCount: 1,
    } } })
    expect(html).toContain('USD $79.00')
    expect(html).toContain('USD $34.90')
    expect(html).toContain('1 coupons available')
    expect(html).toContain('href="https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=keep&amp;aff_fsk=keep-too" target="_blank" rel="noopener noreferrer"')
    expect(html).not.toContain('data-featured-product=')
    expect(html).not.toContain('data-promo-shop-dialog')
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
  it.each(['ae01.alicdn.com', 'ae-pic-a1.aliexpress-media.com'])('renders %s images in Deals and permits exactly the approved CDNs in CSP', host => {
    const fixture = promotionPreviewData('/app/deals') as Parameters<typeof renderDealsPage>[1]
    const image = `https://${host}/kf/example.jpg`
    const campaign = fixture.campaign!
    const html = renderDealsPage('en', { ...fixture, campaign: { ...campaign, content: {
      ...campaign.content, products: [{ ...campaign.content.products[0], image }],
    } } })
    expect(html).toContain(`<img data-promo-image src="${image}"`)
    const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
    expect(headers).toContain("img-src 'self' data: https://ae01.alicdn.com https://ae-pic-a1.aliexpress-media.com https://www.facebook.com;")
    expect(headers).not.toMatch(/img-src[^;]*\*/)
  })
  it('uses a rounded square clipped image frame and an in-frame safe fallback for marketplace products', () => {
    const fixture = promotionPreviewData('/app/deals') as Parameters<typeof renderDealsPage>[1]
    const campaign = fixture.campaign!
    const html = renderDealsPage('en', { ...fixture, campaign: { ...campaign, content: {
      ...campaign.content, products: [
        { ...campaign.content.products[0], image: '/assets/manual-product.webp' },
        { ...campaign.content.products[1], image: 'https://ae-pic-a1.aliexpress-media.com/kf/provider.jpg' },
        { ...campaign.content.products[2], image: 'https://ae01.alicdn.com/kf/provider.jpg' },
        { ...campaign.content.products[3], image: null },
      ],
    } } })
    expect(html).toContain('class="promo-product-image"')
    expect(html).toContain('data-promo-image src="/assets/manual-product.webp"')
    expect(html).toContain('data-promo-image src="https://ae-pic-a1.aliexpress-media.com/kf/provider.jpg"')
    expect(html).toContain('data-promo-image src="https://ae01.alicdn.com/kf/provider.jpg"')
    expect(html).toContain('class="promo-image-fallback" aria-hidden="true">✦</span>')
    expect(html.match(/loading="lazy" decoding="async" width="320" height="320"/g)).toHaveLength(3)
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('overflow:hidden;border:1px solid #37d9f270;border-radius:17px')
    expect(css).toContain('aspect-ratio:1/1;object-fit:cover')
    expect(css).toContain('scale(1.035)')
  })
  it('shows a localized safe empty state on Deals when a LIVE campaign has no ready products', () => {
    const fixture = promotionPreviewData('/app/deals') as Parameters<typeof renderDealsPage>[1]
    const empty = { ...fixture, campaign: { content: { ...fixture.campaign!.content, products: [], categories: [] } } }
    expect(renderDealsPage('en', empty)).toContain('New deals are coming soon.')
    expect(renderDealsPage('ar', empty)).toContain('ستتوفر عروض جديدة قريبًا.')
    expect(renderDealsPage('fr', empty)).toContain('De nouvelles offres arrivent bientôt.')
    expect(renderDealsPage('en', empty)).not.toContain('/app/shop')
  })
  it('renders draft items in the Admin preview without customer-app preview chrome or shopping actions', () => {
    const fixture = promotionPreviewData('/app') as Parameters<typeof renderPromotionsHome>[1]
    const preview = { ...fixture, adminPreview: { campaignId: 42, campaignName: '11.11', state: 'DRAFT' as const } }
    const home = renderPromotionsHome('en', preview)
    const deals = renderDealsPage('en', preview)
    expect(home).not.toContain('Owner Preview')
    expect(home).toContain('/home-promotions/42/preview/deals')
    expect(home).toContain('DRAFT')
    expect(home).toContain('shopping disabled')
    expect(home).not.toContain('data-featured-product=')
    expect(deals).toContain('data-deals-search')
    expect(deals).toContain('data-deals-category')
    expect(deals).toContain('data-deals-sort')
    expect(deals).not.toContain('data-featured-product=')
  })
  it('renders no Admin preview banner in the public customer presentation for any locale', () => {
    const fixture = promotionPreviewData('/app') as Parameters<typeof renderPromotionsHome>[1]
    for (const locale of ['en', 'ar', 'fr'] as const) {
      const preview = { ...fixture, adminPreview: { campaignId: 42, campaignName: '11.11', state: 'DRAFT' as const } }
      expect(renderPromotionsHome(locale, preview)).not.toContain('Owner Preview')
    }
    expect(renderPromotionsHome('en', fixture)).not.toContain('Owner Preview')
  })
})
