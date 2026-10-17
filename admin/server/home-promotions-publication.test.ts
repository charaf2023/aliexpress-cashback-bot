import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  campaign: null as Record<string, unknown> | null,
  actionRows: [] as Array<Record<string, unknown>>,
  saveExecute: vi.fn(async (_query?: unknown) => ({ rows: [{ id: '7', version: 2 }] })),
}))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({ execute: async () => ({ rows: state.campaign ? [state.campaign] : [] }) }) }))
vi.mock('./action-db', () => ({ createActionDatabase: () => ({ execute: state.saveExecute }) }))
import { setHomePromotionPublished } from './home-promotions'
import { parsePromotionContent } from '../../src/promotions/model'

const local = { en: 'Sale', ar: 'Ø¹Ø±Ø¶', fr: 'Offre' }
const product = (id: string, demo = false) => ({ id, enabled: true, published: !demo, sortOrder: 1, image: null,
  title: local, description: local, oldPriceUsd: null, newPriceUsd: '10.00',
  aliExpressProductUrl: demo ? null : 'https://www.aliexpress.com/item/1005000000000000.html', demo,
  startsAt: null, endsAt: null, categoryKeys: [], badge: null, featured: true, visibleInDeals: true,
  benefitLabel: null, ctaText: null, merchantTag: null, coupons: [] })
const content = (backgroundImage: string | null = null) => ({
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

  it('publishes valid campaigns with an immutable uploaded hero after verifying the object', async () => {
    state.campaign = stored({ content: { ...content('/media/promotions/11111111-1111-4111-8111-111111111111.png'), products: [product('real'), product('demo', true)] } })
    const head = vi.fn(async () => ({ httpMetadata: { contentType: 'image/png' } }))
    const result = await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }, { head } as unknown as R2Bucket)
    expect(result).toMatchObject({ ok: true, id: 7, version: 2, published: true, summary: { campaignName: '11.11', heroImageConfigured: true, realPublishedProducts: 1, demoExcluded: 1 } })
    expect(head).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111.png')
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })

  it('rejects expired, malformed, or missing ready media before changing publication', async () => {
    state.campaign = stored({ enabled: false })
    expect(await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })).toMatchObject({ ok: true, published: true })
    state.saveExecute.mockClear()
    state.campaign = stored({ ends_at: '2026-01-01T00:00:00.000Z' })
    expect(await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }, undefined, new Date('2026-02-01T00:00:00Z'))).toMatchObject({ ok: false, reason: 'expired' })
    expect(parsePromotionContent({ ...content(), hero: { ...content().hero, ctaPath: 'https://bad.example/' } })).toBeNull()
    state.campaign = stored({ content: content('/media/promotions/11111111-1111-4111-8111-111111111111.png') })
    expect(await setHomePromotionPublished(7, true, 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }, { head: async () => null } as unknown as R2Bucket)).toMatchObject({ ok: false, reason: 'invalid_media' })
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
