import { afterEach, describe, expect, it, vi } from 'vitest'

const provider = vi.hoisted(() => ({
  fetchFeaturedPromotions: vi.fn(async () => ({
    ok: true as const,
    promotions: [{ promoName: 'Provider promo', promoDescription: null, productCount: 2 }],
    providerResponseCode: '200',
    requestId: 'safe-provider-request',
  })),
}))

vi.mock('cloudflare:workers', () => ({ WorkerEntrypoint: class {}, DurableObject: class {} }))
vi.mock('./aliexpress/featured-promo', async (importOriginal) => ({
  ...await importOriginal<typeof import('./aliexpress/featured-promo')>(),
  fetchFeaturedPromotions: provider.fetchFeaturedPromotions,
}))

import { AliExpressSyncEntrypoint } from './index'

function rpcEntrypoint(): AliExpressSyncEntrypoint {
  const entrypoint = Object.create(AliExpressSyncEntrypoint.prototype) as AliExpressSyncEntrypoint
  Object.defineProperty(entrypoint, 'env', { value: {}, configurable: true })
  return entrypoint
}

describe('AliExpress Featured Promo WorkerEntrypoint RPC contract', () => {
  afterEach(() => {
    provider.fetchFeaturedPromotions.mockClear()
    vi.restoreAllMocks()
  })

  it('exposes the read-only health method and discovery method on the exported RPC entrypoint', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const entrypoint = rpcEntrypoint()
    const health = await entrypoint.checkFeaturedPromoService('123e4567-e89b-42d3-a456-426614174000')
    expect(health).toEqual({
      rpcReachable: true,
      methodAvailable: true,
      correlationId: '123e4567-e89b-42d3-a456-426614174000',
    })
    expect(provider.fetchFeaturedPromotions).not.toHaveBeenCalled()

    const result = await entrypoint.fetchFeaturedPromotions(health.correlationId)
    expect(result).toMatchObject({ ok: true, promotions: [{ promoName: 'Provider promo' }], correlationId: health.correlationId })
    expect(provider.fetchFeaturedPromotions).toHaveBeenCalledOnce()
  })
})
