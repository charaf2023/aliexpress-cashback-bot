import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('../db/client', () => ({ createDatabase: () => ({ execute: state.execute }) }))

import { invalidateCustomerPromotionCaches, readCustomerDealsCatalog, readCustomerHomePromotion } from './read-service'

const local = { en: 'Sale', ar: 'عرض', fr: 'Offre' }
const hero = { title: local, subtitle: local, eyebrow: local, ctaText: local, ctaPath: '/app/deals', backgroundImage: '/assets/cashly-1111-hero.webp', foregroundImage: null, couponSummary: false, autoplay: true, autoplayIntervalSeconds: 5 }
const content = { hero, products: [{ id: 'phone', published: true, sortOrder: 1, image: null, title: local, description: local, oldPriceUsd: '79.00', newPriceUsd: '34.90', aliExpressProductUrl: 'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=preserve&aff_fsk=tracking', categoryKeys: [], badge: null, coupons: [] }], categories: [], tiles: [] }

class FakeCache {
  private readonly entries = new Map<string, Response>()
  async match(request: Request): Promise<Response | undefined> { return this.entries.get(request.url)?.clone() }
  async put(request: Request, response: Response): Promise<void> { this.entries.set(request.url, response.clone()) }
  async delete(request: Request): Promise<boolean> { return this.entries.delete(request.url) }
  get keys(): string[] { return [...this.entries.keys()] }
  expire(kind: string): void { for (const key of this.entries.keys()) if (key.includes(`/${kind}?`)) this.entries.delete(key) }
  maxAge(kind: string): string | null { return [...this.entries.entries()].find(([key]) => key.includes(`/${kind}?`))?.[1].headers.get('Cache-Control') ?? null }
}

describe('shared promotion read cache', () => {
  beforeEach(() => state.execute.mockReset())

  it('does not cache a missing live campaign so first publication is immediately visible', async () => {
    const cache = new FakeCache()
    const options = { cache: cache as unknown as Cache, requestUrl: 'https://cashly.test/api/customer/home-promotions' }
    state.execute.mockResolvedValueOnce({ rows: [] })
    const absent = await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(absent.campaign).toBeNull()
    expect(absent.cacheState).toBe('CACHE_MISS')
    expect(cache.keys).toHaveLength(0)

    state.execute.mockResolvedValueOnce({ rows: [{ content }] })
    const published = await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(published.campaign?.content.hero.title.en).toBe('Sale')
    expect(published.cacheState).toBe('CACHE_MISS')
    expect(state.execute).toHaveBeenCalledTimes(2)
  })

  it('invalidates only shared Home and Deals promotion entries without querying Neon', async () => {
    const cache = new FakeCache()
    const options = { cache: cache as unknown as Cache, requestUrl: 'https://cashly.test/api/customer/deals' }
    state.execute.mockResolvedValue({ rows: [{ content }] })
    await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date(), options)
    await readCustomerDealsCatalog({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(cache.keys).toHaveLength(2)
    expect(await invalidateCustomerPromotionCaches(options)).toEqual({ home: true, deals: true })
    expect(cache.keys).toHaveLength(0)
    expect(state.execute).toHaveBeenCalledTimes(2)
  })

  it('serves a warm Home hero cache without any promotion database read', async () => {
    const cache = new FakeCache()
    state.execute.mockResolvedValue({ rows: [{ content }] })
    const options = { cache: cache as unknown as Cache, requestUrl: 'https://cashly.test/api/customer/home-promotions' }
    const first = await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date('2026-10-18T00:00:00.000Z'), options)
    const second = await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date('2026-10-18T00:00:01.000Z'), options)
    expect(first.campaign?.content.hero.title.en).toBe('Sale')
    expect(first).not.toHaveProperty('products')
    expect(second.cacheState).toBe('CACHE_HIT')
    expect(state.execute).toHaveBeenCalledTimes(1)
    expect(cache.keys[0]).toContain('/home?format=1')
    expect(cache.maxAge('home')).toBe('public, max-age=600')
    const warmHit = await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(warmHit.cacheState).toBe('CACHE_HIT')
    expect(state.execute).toHaveBeenCalledTimes(1)

    cache.expire('home') // models the documented 10-minute maximum staleness
    state.execute.mockResolvedValueOnce({ rows: [{ content: { ...content, hero: { ...hero, title: { ...local, en: 'New sale' } } } }] })
    const changed = await readCustomerHomePromotion({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(changed.campaign?.content.hero.title.en).toBe('New sale')
    expect(changed.cacheState).toBe('CACHE_MISS')
    expect(state.execute).toHaveBeenCalledTimes(2)
  })

  it('serves a warm Deals cache without any promotion database read and reloads after its bounded TTL', async () => {
    const cache = new FakeCache()
    state.execute.mockResolvedValueOnce({ rows: [{ content }] })
    const options = { cache: cache as unknown as Cache, requestUrl: 'https://cashly.test/api/customer/deals' }
    const first = await readCustomerDealsCatalog({ DATABASE_URL: 'unused' }, new Date('2026-10-18T00:00:00.000Z'), options)
    expect(first.campaign?.content.products).toHaveLength(1)
    const second = await readCustomerDealsCatalog({ DATABASE_URL: 'unused' }, new Date('2026-10-18T00:00:01.000Z'), options)
    expect(second.cacheState).toBe('CACHE_HIT')
    expect(second.campaign?.content.products[0].aliExpressProductUrl).toBe(content.products[0].aliExpressProductUrl)
    expect(state.execute).toHaveBeenCalledTimes(1)
    expect(cache.keys[0]).toContain('/deals?format=1')

    expect(cache.maxAge('deals')).toBe('public, max-age=300')

    cache.expire('deals') // models the documented five-minute maximum staleness after a campaign switch
    const campaignB = { ...content, products: [{ ...content.products[0], id: 'watch', title: { ...local, en: 'Watch' } }] }
    state.execute.mockResolvedValueOnce({ rows: [{ content: campaignB }] })
    const switched = await readCustomerDealsCatalog({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(switched.campaign?.content.products.map(product => product.title.en)).toEqual(['Watch'])
    expect(state.execute).toHaveBeenCalledTimes(2)

    const switchedWarm = await readCustomerDealsCatalog({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(switchedWarm.campaign?.content.products.map(product => product.title.en)).toEqual(['Watch'])
    expect(state.execute).toHaveBeenCalledTimes(2)

    cache.expire('deals') // product unpublish also takes effect by the same bounded TTL
    state.execute.mockResolvedValueOnce({ rows: [{ content: { ...campaignB, products: [] } }] })
    const unpublished = await readCustomerDealsCatalog({ DATABASE_URL: 'unused' }, new Date(), options)
    expect(unpublished.campaign?.content.products).toHaveLength(0)
    expect(state.execute).toHaveBeenCalledTimes(3)
  })
})
