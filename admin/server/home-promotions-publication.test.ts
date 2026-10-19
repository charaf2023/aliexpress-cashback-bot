import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'

const state = vi.hoisted(() => ({
  campaign: null as Record<string, unknown> | null,
  actionRows: [] as Array<Record<string, unknown>>,
  saveExecute: vi.fn(async (_query?: unknown) => ({ rows: [{ id: '7', version: 2 }] })),
}))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({ execute: async () => ({ rows: state.campaign ? [state.campaign] : [] }) }) }))
vi.mock('./action-db', () => ({ createActionDatabase: () => ({ execute: state.saveExecute }) }))
import { importAliExpressPromotionProducts, listHomePromotions, safePromotionRow, saveHomePromotion, setHomePromotionPublished } from './home-promotions'
import { activePromotionContent, parsePromotionCampaignInput, parsePromotionContent, promotionProductReadinessIssues } from '../../src/promotions/model'
import { promoMediaContentType, promoMediaObjectKey } from '../../src/promotions/media'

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
    expect(head).toHaveBeenCalledWith('promotions/11111111-1111-4111-8111-111111111111.png')
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })

  it('persists product upload references, validates their prefixed R2 objects, and accepts replacement images', async () => {
    const firstImage = '/media/promotions/11111111-1111-4111-8111-111111111111.png'
    const secondImage = '/media/promotions/22222222-2222-4222-8222-222222222222.jpg'
    const replacement = '/media/promotions/33333333-3333-4333-8333-333333333333.webp'
    expect([promoMediaObjectKey(firstImage), promoMediaContentType(firstImage)]).toEqual(['promotions/11111111-1111-4111-8111-111111111111.png', 'image/png'])
    const uploadedContent = { ...content(), products: [
      product('product-a', { image: firstImage }), product('product-b', { image: secondImage }),
    ] }
    const input = parsePromotionCampaignInput({
      id: 7, expectedVersion: 1, campaignName: '11.11', priority: 100, enabled: true, published: false,
      startsAt: null, endsAt: null, content: uploadedContent,
    })!
    expect(input.content.products.map(item => item.image)).toEqual([firstImage, secondImage])
    await saveHomePromotion(input, 'owner', { ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    const query = state.saveExecute.mock.calls[0]?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const savedJson = new PgDialect().sqlToQuery(query).params
      .find((value): value is string => typeof value === 'string' && value.includes('product-a'))
    expect(savedJson).toBeDefined()
    const savedContent = JSON.parse(savedJson!)
    expect(savedContent.products.map((item: { image: string }) => item.image)).toEqual([firstImage, secondImage])
    state.campaign = stored({ version: 2, content: savedContent })

    const available = new Set([
      'promotions/11111111-1111-4111-8111-111111111111.png',
      'promotions/22222222-2222-4222-8222-222222222222.jpg',
    ])
    const head = vi.fn(async (key: string) => available.has(key)
      ? { httpMetadata: { contentType: key.endsWith('.jpg') ? 'IMAGE/JPEG; charset=binary' : key.endsWith('.webp') ? 'image/webp' : 'image/png' } }
      : null)
    const firstRead = await listHomePromotions({ DATABASE_URL: 'unused' }, { head } as unknown as R2Bucket)
    expect(firstRead.campaigns[0]?.content.products.map(item => item.image)).toEqual([firstImage, secondImage])
    expect(head.mock.calls.map(([key]) => key)).toContain('promotions/11111111-1111-4111-8111-111111111111.png')
    expect(head.mock.calls.map(([key]) => key)).toContain('promotions/22222222-2222-4222-8222-222222222222.jpg')
    expect(await Promise.all(head.mock.results.map(result => result.value))).toEqual([
      { httpMetadata: { contentType: 'image/png' } },
      { httpMetadata: { contentType: 'IMAGE/JPEG; charset=binary' } },
    ])
    expect(firstRead.campaigns[0]?.readiness).toMatchObject({ ready: true, blockers: [] })

    const replacementInput = parsePromotionCampaignInput({
      id: 7, expectedVersion: 2, campaignName: '11.11', priority: 100, enabled: true, published: false,
      startsAt: null, endsAt: null, content: { ...savedContent, products: [
        product('product-a', { image: replacement }), product('product-b', { image: secondImage }),
      ] },
    })!
    await saveHomePromotion(replacementInput, 'owner', { ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    const replacementQuery = state.saveExecute.mock.calls[1]?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const replacementJson = new PgDialect().sqlToQuery(replacementQuery).params
      .find((value): value is string => typeof value === 'string' && value.includes('product-a'))
    expect(replacementJson).toBeDefined()
    state.campaign = stored({ version: 3, content: JSON.parse(replacementJson!) })
    available.add('promotions/33333333-3333-4333-8333-333333333333.webp')
    const reread = await listHomePromotions({ DATABASE_URL: 'unused' }, { head } as unknown as R2Bucket)
    expect(reread.campaigns[0]?.content.products.map(item => item.image)).toEqual([replacement, secondImage])
    expect(reread.campaigns[0]?.readiness).toMatchObject({ ready: true, blockers: [] })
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

  it('upserts provider identity without overwriting manual products and keeps campaign publication unchanged', async () => {
    const manual = product('manual-watch', { title: { ...local, en: 'Owner watch' }, source: 'manual', providerProductId: '1234567890' })
    state.campaign = stored({ content: { ...content(), products: [manual] } })
    const providerItem = {
      providerProductId: '1234567890', title: 'Provider watch', image: 'https://ae01.alicdn.com/kf/watch.jpg',
      salePrice: '9.90', priceCurrency: 'USD', originalPriceUsd: '19.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_abc?aff=exact', rating: '4.8', volume: 90,
      categoryId: '4', couponCode: null, promotionName: '11.11', providerRank: 1,
    }
    const protectedResult = await importAliExpressPromotionProducts(7, 1, [providerItem], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(protectedResult).toMatchObject({ ok: true, importedNew: 0, updated: 0, unchanged: 1, version: 1 })
    expect(state.saveExecute).not.toHaveBeenCalled()

    state.campaign = stored({ content: { ...content(), products: [] } })
    const imported = await importAliExpressPromotionProducts(7, 1, [providerItem], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(imported).toMatchObject({ ok: true, importedNew: 1, updated: 0, unchanged: 0, version: 2 })
    const query = state.saveExecute.mock.calls.at(-1)?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serialized = new PgDialect().sqlToQuery(query).params.find((value): value is string => typeof value === 'string' && value.includes('providerProductId'))
    const saved = JSON.parse(serialized!).products[0]
    expect(saved).toMatchObject({ id: 'ae-1234567890', source: 'aliexpress_auto', providerProductId: '1234567890', providerRating: '4.8', providerVolume: 90, published: true, aliExpressProductUrl: providerItem.destinationUrl, image: providerItem.image })
    const publicContent = activePromotionContent(parsePromotionContent({ ...content(), products: [saved] })!, '2026-11-11T12:00:00.000Z')
    expect(promotionProductReadinessIssues(saved)).toEqual([])
    expect(publicContent.products[0]?.image).toBe(providerItem.image)
    expect(saved.coupons).toEqual([])
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })

  it('does not rewrite an unchanged provider product on a later manual import', async () => {
    state.campaign = stored({ content: { ...content(), products: [] } })
    const providerItem = {
      providerProductId: '9876543210', title: 'Provider keyboard', image: 'https://ae01.alicdn.com/kf/keyboard.jpg',
      salePrice: '19.90', priceCurrency: 'USD', originalPriceUsd: '29.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_keyboard?aff=exact', rating: '4.7', volume: 75,
      categoryId: '4', couponCode: 'PROMO', promotionName: '11.11', providerRank: 2,
    }
    await importAliExpressPromotionProducts(7, 1, [providerItem], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    const query = state.saveExecute.mock.calls.at(-1)?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serialized = new PgDialect().sqlToQuery(query).params.find((value): value is string => typeof value === 'string' && value.includes('providerProductId'))
    const savedProduct = JSON.parse(serialized!).products[0]
    state.campaign = stored({ version: 2, content: { ...content(), products: [savedProduct] } })
    state.saveExecute.mockClear()

    const repeated = await importAliExpressPromotionProducts(7, 2, [providerItem], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })

    expect(repeated).toMatchObject({ ok: true, importedNew: 0, updated: 0, unchanged: 1, version: 2 })
    expect(state.saveExecute).not.toHaveBeenCalled()
  })

  it('refreshes only an imported product image on re-import without touching a manual image', async () => {
    const manualImage = '/media/promotions/11111111-1111-4111-8111-111111111111.png'
    const existingAuto = product('ae-1234567890', { source: 'aliexpress_auto', providerProductId: '1234567890', image: 'https://ae01.alicdn.com/kf/old.jpg' })
    const manual = product('owner-watch', { source: 'manual', image: manualImage })
    state.campaign = stored({ content: { ...content(), products: [manual, existingAuto] } })
    const incoming = {
      providerProductId: '1234567890', title: 'Provider watch', image: 'https://ae-pic-a1.aliexpress-media.com/kf/new.jpg',
      salePrice: '9.90', priceCurrency: 'USD', originalPriceUsd: '19.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_abc', rating: null, volume: null,
      categoryId: null, couponCode: null, promotionName: '11.11', providerRank: 1,
    }
    const result = await importAliExpressPromotionProducts(7, 1, [incoming], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(result).toMatchObject({ ok: true, updated: 1 })
    const query = state.saveExecute.mock.calls.at(-1)?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serialized = new PgDialect().sqlToQuery(query).params.find((value): value is string => typeof value === 'string' && value.includes('providerProductId'))
    const savedProducts = JSON.parse(serialized!).products
    expect(savedProducts.find((item: { id: string }) => item.id === 'owner-watch').image).toBe(manualImage)
    expect(savedProducts.find((item: { id: string }) => item.id === 'ae-1234567890').image).toBe(incoming.image)
  })

  it.each(['ae01.alicdn.com', 'ae-pic-a1.aliexpress-media.com'])('persists and reads back %s on re-import of an image-less auto product', async host => {
    const existing = product('ae-1234567890', {
      image: null, source: 'aliexpress_auto', providerProductId: '1234567890',
      title: { en: 'Provider watch', ar: 'Provider watch', fr: 'Provider watch' },
      oldPriceUsd: '19.90', newPriceUsd: '9.90',
      aliExpressProductUrl: 'https://s.click.aliexpress.com/e/_watch',
      providerPromotionName: '11.11', providerRank: 1,
      providerLastSyncedAt: '2026-10-01T00:00:00.000Z', providerRating: null, providerVolume: null,
      categoryKeys: [], coupons: [], published: true,
    })
    state.campaign = stored({ content: { ...content(), products: [existing] } })
    const image = `https://${host}/kf/example.jpg?width=800&token=exact%2Bvalue`
    const incoming = {
      providerProductId: '1234567890', title: 'Provider watch', image,
      salePrice: '9.90', priceCurrency: 'USD', originalPriceUsd: '19.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_watch', rating: null, volume: null,
      categoryId: null, couponCode: null, promotionName: '11.11', providerRank: 1,
    }
    const result = await importAliExpressPromotionProducts(7, 1, [incoming], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(result).toMatchObject({ ok: true, importedNew: 0, updated: 1, unchanged: 0 })
    const query = state.saveExecute.mock.calls.at(-1)?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serialized = new PgDialect().sqlToQuery(query).params.find((value): value is string => typeof value === 'string' && value.includes('providerProductId'))
    expect(serialized).toBeDefined()
    const savedContent = JSON.parse(serialized!)
    expect(savedContent.products).toHaveLength(1)
    expect(savedContent.products[0].image).toBe(image)
    state.campaign = stored({ version: 2, content: savedContent })
    const readback = await listHomePromotions({ DATABASE_URL: 'unused' })
    const savedProduct = readback.campaigns[0].content.products[0]
    expect(savedProduct.image).toBe(image)
    expect(readback.campaigns[0].readiness.blockers).toEqual([])
    expect(promotionProductReadinessIssues(savedProduct)).toEqual([])
    expect(activePromotionContent(readback.campaigns[0].content, '2026-11-11T12:00:00.000Z').products[0]?.image).toBe(image)
  })

  it('does not silently import a product with no approved provider image', async () => {
    state.campaign = stored({ content: { ...content(), products: [] } })
    const incoming = {
      providerProductId: '1234567890', title: 'Provider watch', image: null,
      salePrice: '9.90', priceCurrency: 'USD', originalPriceUsd: '19.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_watch', rating: null, volume: null,
      categoryId: null, couponCode: null, promotionName: '11.11', providerRank: 1,
    }
    const result = await importAliExpressPromotionProducts(7, 1, [incoming], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(result).toMatchObject({ ok: true, importedNew: 0, updated: 0, rejected: [{ providerProductId: '1234567890', reason: 'approved_provider_image_missing' }] })
    expect(state.saveExecute).not.toHaveBeenCalled()
  })

  it('preserves an existing auto image if a later provider response omits images', async () => {
    const image = 'https://ae01.alicdn.com/kf/existing.jpg'
    const existing = product('ae-1234567890', {
      source: 'aliexpress_auto', providerProductId: '1234567890', image,
      title: { en: 'Provider watch', ar: 'Provider watch', fr: 'Provider watch' },
      oldPriceUsd: '19.90', newPriceUsd: '9.90', aliExpressProductUrl: 'https://s.click.aliexpress.com/e/_watch',
      providerPromotionName: '11.11', providerRank: 1, providerLastSyncedAt: '2026-10-01T00:00:00.000Z',
      providerRating: null, providerVolume: null, categoryKeys: [], coupons: [], published: true,
    })
    state.campaign = stored({ content: { ...content(), products: [existing] } })
    const incoming = {
      providerProductId: '1234567890', title: 'Provider watch', image: null,
      salePrice: '8.90', priceCurrency: 'USD', originalPriceUsd: '19.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_watch', rating: null, volume: null,
      categoryId: null, couponCode: null, promotionName: '11.11', providerRank: 1,
    }
    const result = await importAliExpressPromotionProducts(7, 1, [incoming], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    expect(result).toMatchObject({ ok: true, updated: 1 })
    const query = state.saveExecute.mock.calls.at(-1)?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serialized = new PgDialect().sqlToQuery(query).params.find((value): value is string => typeof value === 'string' && value.includes('providerProductId'))
    const saved = JSON.parse(serialized!).products[0]
    expect(saved.image).toBe(image)
    expect(saved.newPriceUsd).toBe('8.90')
  })

  it('keeps an unready provider product Draft and returns its exact readiness reason', async () => {
    state.campaign = stored({ content: { ...content(), products: [] } })
    const providerItem = {
      providerProductId: '1234500000', title: 'Zero-price item', image: 'https://ae01.alicdn.com/kf/item.jpg',
      salePrice: '0.00', priceCurrency: 'USD', originalPriceUsd: '19.90',
      destinationUrl: 'https://s.click.aliexpress.com/e/_zero?aff=exact', rating: null, volume: null,
      categoryId: null, couponCode: null, promotionName: '11.11', providerRank: 3,
    }

    const imported = await importAliExpressPromotionProducts(7, 1, [providerItem], 'owner', { DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    const query = state.saveExecute.mock.calls.at(-1)?.[0] as Parameters<PgDialect['sqlToQuery']>[0]
    const serialized = new PgDialect().sqlToQuery(query).params.find((value): value is string => typeof value === 'string' && value.includes('providerProductId'))
    const savedProduct = JSON.parse(serialized!).products[0]

    expect(imported).toMatchObject({ ok: true, importedNew: 1, needsAttention: [{ providerProductId: '1234500000', reasons: [expect.stringContaining('sale price must be greater than $0.00 USD')] }] })
    expect(savedProduct.published).toBe(false)
    expect(state.saveExecute).toHaveBeenCalledOnce()
  })
})
