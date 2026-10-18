import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'

const state = vi.hoisted(() => ({
  campaign: null as Record<string, unknown> | null,
  actionRows: [] as Array<Record<string, unknown>>,
  saveExecute: vi.fn(async (_query?: unknown) => ({ rows: [{ id: '7', version: 2 }] })),
}))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({ execute: async () => ({ rows: state.campaign ? [state.campaign] : [] }) }) }))
vi.mock('./action-db', () => ({ createActionDatabase: () => ({ execute: state.saveExecute }) }))
import { safePromotionRow, saveHomePromotion, setHomePromotionPublished } from './home-promotions'
import { parsePromotionCampaignInput, parsePromotionContent } from '../../src/promotions/model'

const local = { en: 'Sale', ar: 'Ø¹Ø±Ø¶', fr: 'Offre' }
const product = (id: string, overrides: Record<string, unknown> = {}) => ({ id, enabled: true, published: true, sortOrder: 1, image: null,
  title: local, description: local, oldPriceUsd: null, newPriceUsd: '10.00',
  aliExpressProductUrl: 'https://www.aliexpress.com/item/1005000000000000.html',
  startsAt: null, endsAt: null, categoryKeys: [], badge: null, featured: true, visibleInDeals: true,
  benefitLabel: null, ctaText: null, merchantTag: null, coupons: [], ...overrides })
const content = (backgroundImage: string | null = '/assets/cashly-1111-hero.webp') => ({
  hero: { title: local, subtitle: local, eyebrow: local, ctaText: local, ctaPath: '/app/deals', backgroundImage,
    foregroundImage: null, couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 },
  products: [], categories: [], tiles: [],
})
function stored(overrides: Record<string, unknown> = {}) {
  return { id: '7', campaign_name: '11.11', priority: 100, enabled: true, published: false,
    starts_at: null, ends_at: null, content: content(), version: 1, updated_at: '2026-10-01T00:00:00.000Z', ...overrides }
}

describe('Home Promotions publication validation', () => {
  beforeEach(() => {
    state.campaign = stored()
    state.saveExecute.mockClear()
  })

  it('round-trips distinct AliExpress destinations through the Admin save payload and server reader', async () => {
    const direct = 'https://www.aliexpress.com/item/1005001234567890.html'
    const short = 'https://a.aliexpress.com/_AbCdEf?aff_fcid=private-tracking'
    const promotion = 'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=provider-value&aff_fsk=preserve'
    const input = parsePromotionCampaignInput({
      id: 7, expectedVersion: 1, campaignName: '11.11', priority: 100, enabled: true, published: false,
      startsAt: null, endsAt: null,
      content: { ...content(), products: [product('watch-one', { aliExpressProductUrl: direct }), product('watch-two', { aliExpressProductUrl: short }), product('watch-three', { aliExpressProductUrl: promotion })] },
    })!
    const beforeSave = safePromotionRow({ ...stored(), content: { ...content(), products: [product('watch-one', { aliExpressProductUrl: null }), product('watch-two', { aliExpressProductUrl: null }), product('watch-three', { aliExpressProductUrl: null })] } })
    expect(beforeSave.readiness.blockers.filter(issue => issue.code === 'invalid_destination')).toHaveLength(3)
    expect(input).not.toBeNull()
    await saveHomePromotion(input, 'owner', { ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    const statement = state.saveExecute.mock.calls[0]?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serializedContent = new PgDialect().sqlToQuery(statement).params
      .find((value): value is string => typeof value === 'string' && value.includes('"aliExpressProductUrl"'))
    expect(serializedContent).toBeDefined()
    const persistedContent = JSON.parse(serializedContent!)
    expect(persistedContent.products.map((item: { aliExpressProductUrl: string }) => item.aliExpressProductUrl)).toEqual([direct, short, promotion])

    const reread = safePromotionRow({ ...stored(), content: persistedContent, version: 2 })
    expect(reread.content.products.map(item => item.aliExpressProductUrl)).toEqual([direct, short, promotion])
    expect(reread.readiness).toMatchObject({ ready: true, blockers: [] })
  })

  it('publishes valid campaigns with an immutable uploaded hero after verifying the object', async () => {
    state.campaign = stored({ content: { ...content('/media/promotions/11111111-1111-4111-8111-111111111111.png'), products: [product('real'), product('unfinished', { published: false, newPriceUsd: '', aliExpressProductUrl: null })] } })
    const head = vi.fn(async () => ({ httpMetadata: { contentType: 'image/png' } }))
    const result = await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }, { head } as unknown as R2Bucket)
    expect(result).toMatchObject({ ok: true, id: 7, version: 2, published: true, summary: { campaignName: '11.11', heroImageConfigured: true, publishedProducts: 1 } })
    expect(head).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111.png')
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })

  it('allows incomplete Draft products and reports campaign/media blockers before publication', async () => {
    state.campaign = stored({ content: { ...content(), products: [product('unfinished', { published: false, newPriceUsd: '', aliExpressProductUrl: null })] } })
    expect(await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })).toMatchObject({ ok: true, published: true })
    state.saveExecute.mockClear()
    state.campaign = stored({ enabled: false })
    expect(await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })).toMatchObject({ ok: false, reason: 'publication_blocked', blockers: [{ code: 'campaign_disabled' }] })
    expect(state.saveExecute).not.toHaveBeenCalled()
    expect(parsePromotionContent({ ...content(), hero: { ...content().hero, ctaPath: 'https://bad.example/' } })).toBeNull()
    state.campaign = stored({ content: content('/media/promotions/11111111-1111-4111-8111-111111111111.png') })
    expect(await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }, { head: async () => null } as unknown as R2Bucket)).toMatchObject({ ok: false, reason: 'publication_blocked', blockers: [{ code: 'promotion_media_unavailable' }] })
    expect(state.saveExecute).not.toHaveBeenCalled()
  })

  it('unpublishes without deleting content and does not require media to be available', async () => {
    state.campaign = stored({ published: true, content: content('/media/promotions/11111111-1111-4111-8111-111111111111.png') })
    const result = await setHomePromotionPublished(7, false, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(result).toMatchObject({ ok: true, published: false })
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })
  it('uses the atomic versioned database publication operation', async () => {
    state.campaign = stored({ id: '7', version: 9 })
    const result = await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(result).toMatchObject({ ok: true, version: 2, published: true })
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })
})
