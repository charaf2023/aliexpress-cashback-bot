import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({ execute: async () => ({ rows: state.rows }) }) }))

import { listHomePromotions, readHomePromotionPreview } from './home-promotions'

const local = { en: 'Sale', ar: 'عرض', fr: 'Offre' }
const content = {
  hero: { title: local, subtitle: local, eyebrow: local, ctaText: local, ctaPath: '/app/deals', backgroundImage: null, foregroundImage: null, couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 },
  products: [
    { id: 'published', enabled: true, published: true, sortOrder: 1, image: null, title: local, description: local, oldPriceUsd: null, newPriceUsd: '10.00', aliExpressProductUrl: 'https://www.aliexpress.com/item/1005000000000000.html', startsAt: null, endsAt: null, categoryKeys: [], badge: null, coupons: [] },
    { id: 'draft', enabled: false, published: false, sortOrder: 2, image: null, title: { en: '', ar: '', fr: '' }, description: { en: '', ar: '', fr: '' }, oldPriceUsd: null, newPriceUsd: '', aliExpressProductUrl: null, startsAt: null, endsAt: null, categoryKeys: [], badge: null, coupons: [] },
  ],
  categories: [{ key: 'ready', enabled: true, sortOrder: 1, name: local, image: null }, { key: 'draft-category', enabled: false, sortOrder: 2, name: { en: '', ar: '', fr: '' }, image: null }],
  tiles: [{ id: 'ready-tile', enabled: true, sortOrder: 1, title: local, subtitle: local, image: null, ctaText: local, ctaPath: '/app/deals' }, { id: 'draft-tile', enabled: false, sortOrder: 2, title: { en: '', ar: '', fr: '' }, subtitle: { en: '', ar: '', fr: '' }, image: null, ctaText: { en: '', ar: '', fr: '' }, ctaPath: '/app/deals' }],
}

describe('Admin campaign preview reader', () => {
  beforeEach(() => {
    state.rows = [
      { id: '12', campaign_name: 'Draft campaign', priority: 90, enabled: false, published: false, starts_at: null, ends_at: null, content, version: 4, updated_at: '2026-10-01T00:00:00Z' },
      { id: '13', campaign_name: 'Different campaign', priority: 80, enabled: true, published: true, starts_at: null, ends_at: null, content: { ...content, products: [] }, version: 1, updated_at: '2026-10-01T00:00:00Z' },
    ]
  })

  it('uses the explicitly selected campaign and includes Draft and Published content', async () => {
    const result = await readHomePromotionPreview(12, { DATABASE_URL: 'unused' })
    expect(result?.adminPreview).toEqual({ campaignId: 12, campaignName: 'Draft campaign', state: 'DRAFT' })
    expect(result?.campaign.content.products.map(product => [product.title.en, product.published])).toEqual([['Sale', true], ['', false]])
    expect(result?.campaign.content.categories.map(category => category.published)).toEqual([true, false])
    expect(result?.campaign.content.tiles.map(tile => tile.published)).toEqual([true, false])
    expect(await readHomePromotionPreview(999, { DATABASE_URL: 'unused' })).toBeNull()
  })

  it('keeps the normal published-campaign content reader separate from preview semantics', async () => {
    const listed = await listHomePromotions({ DATABASE_URL: 'unused' })
    expect(listed.campaigns).toHaveLength(2)
    const preview = await readHomePromotionPreview(13, { DATABASE_URL: 'unused' })
    expect(preview?.adminPreview.state).toBe('LIVE')
    expect(preview?.adminPreview.campaignId).toBe(13)
  })
})
