import { beforeEach, describe, expect, it, vi } from 'vitest'

const services = vi.hoisted(() => ({
  list: vi.fn(async () => ({ campaigns: [] })),
  preview: vi.fn(async () => null),
  save: vi.fn(async () => ({ id: 1, version: 1 })),
  publish: vi.fn(async (id: number, published: boolean) => ({ ok: true as const, id, version: 2, published, summary: { campaignName: '11.11', startsAt: null, endsAt: null, publishedProducts: 0, categories: 8, tiles: 3, heroImageConfigured: true } })),
  fetchFeatured: vi.fn(async () => ({ items: [{ providerProductId: '1234567890', title: 'Watch', image: 'https://ae01.alicdn.com/kf/watch.jpg', salePrice: '9.90', priceCurrency: 'USD', originalPriceUsd: '19.90', destinationUrl: 'https://s.click.aliexpress.com/e/_abc?aff=x', rating: null, volume: 10, categoryId: '12', couponCode: null, promotionName: '11.11', providerRank: 1 }], pagesFetched: 2 })),
  discoverFeatured: vi.fn(async () => ({ ok: true as const, promotions: [{ promoName: 'Promo A', promoDescription: 'Description A', productCount: 100 }], providerResponseCode: '200', requestId: 'safe-request-id' })),
  checkFeaturedPromoService: vi.fn(async (correlationId: string) => ({ rpcReachable: true as const, methodAvailable: true, correlationId })),
  importFeatured: vi.fn(async () => ({ ok: true as const, importedNew: 1, updated: 0, unchanged: 0, rejected: [], version: 2, campaignLive: false })),
  deleteCampaign: vi.fn(async () => ({ ok: true as const, campaignName: '11.11', products: 12, categories: 8, tiles: 3 })),
}))
vi.mock('./server/home-promotions', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/home-promotions')>(),
  listHomePromotions: services.list, readHomePromotionPreview: services.preview, saveHomePromotion: services.save, setHomePromotionPublished: services.publish,
  fetchFeaturedPromoProducts: services.fetchFeatured, importAliExpressPromotionProducts: services.importFeatured,
  deleteDraftHomePromotion: services.deleteCampaign,
}))
vi.mock('../src/aliexpress/featured-promo', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/aliexpress/featured-promo')>(),
  fetchFeaturedPromoProducts: services.fetchFeatured,
}))
import { createAdminApp } from './worker'
import type { AdminActor } from './server/action-security'

const env = { ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'postgres://unit-fixture',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com', CF_ACCESS_AUD: 'test-audience', MAIN_WORKER: { fetchFeaturedPromoProducts: services.fetchFeatured, fetchFeaturedPromotions: services.discoverFeatured, checkFeaturedPromoService: services.checkFeaturedPromoService } as never }
const verified = async () => ({ email: 'owner@example.test', subject: 'owner-subject', groups: [], issuedAt: null })
const identity = async (_request: Request, value: Awaited<ReturnType<typeof verified>>) => value
const actor = (role: AdminActor['roles'][number]): AdminActor => ({ subject: `${role}-subject`, email: null, roles: [role], authenticatedAt: null })
const appFor = (role: AdminActor['roles'][number]) => createAdminApp(verified, undefined, identity as never, async () => actor(role), true)
const headers = { 'Cf-Access-Jwt-Assertion': 'verified-token', 'content-type': 'application/json', origin: 'https://admin.test', cookie: 'admin_csrf=test-csrf', 'x-csrf-token': 'test-csrf' }
const local = { en: 'Deal', ar: 'عرض', fr: 'Offre' }
const body = JSON.stringify({ id: null, expectedVersion: null, campaignName: '11.11', priority: 1, enabled: true, published: false,
  startsAt: null, endsAt: null, content: { hero: { title: local, subtitle: local, eyebrow: local, ctaText: local,
    ctaPath: '/app/shop', backgroundImage: null, foregroundImage: null, couponSummary: true, autoplay: true, autoplayIntervalSeconds: 5 },
  products: [], categories: [], tiles: [] } })

describe('Admin Home Promotions authorization', () => {
  beforeEach(() => vi.clearAllMocks())
  it('allows Owner read/write and denies Finance, Operations, Support and Read-only server-side', async () => {
    const owner = appFor('owner')
    expect((await owner.request('https://admin.test/api/admin/home-promotions', { headers }, env)).status).toBe(200)
    expect((await owner.request('https://admin.test/api/admin/actions/home-promotions', { method: 'POST', headers, body }, env)).status).toBe(200)
    expect(services.save).toHaveBeenCalledWith(expect.objectContaining({ campaignName: '11.11' }), 'owner-subject', expect.anything())
    expect((await owner.request('https://admin.test/api/admin/actions/home-promotions', { method: 'POST', headers, body: body.replace('published":false','published":true') }, env)).status).toBe(409)
    for (const role of ['finance','operations','support','read_only'] as const) {
      const app = appFor(role)
      expect((await app.request('https://admin.test/api/admin/home-promotions', { headers }, env)).status).toBe(403)
      expect((await app.request('https://admin.test/api/admin/actions/home-promotions', { method: 'POST', headers, body }, env)).status).toBe(403)
    }
  })
  it('enforces Access auth, Origin/CSRF, strict body validation and size bounds', async () => {
    const owner = appFor('owner')
    expect((await owner.request('https://admin.test/api/admin/home-promotions', {}, env)).status).toBe(401)
    expect((await owner.request('https://admin.test/api/admin/actions/home-promotions', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'verified-token', 'content-type': 'application/json' }, body }, env)).status).toBe(403)
    expect((await owner.request('https://admin.test/api/admin/actions/home-promotions', { method: 'POST', headers, body: body.replace('/app/shop','javascript:alert(1)') }, env)).status).toBe(400)
    expect((await owner.request('https://admin.test/api/admin/actions/home-promotions', { method: 'POST', headers: { ...headers, 'content-length': '102401' }, body }, env)).status).toBe(413)
    expect(services.save).not.toHaveBeenCalled()
  })
  it('permits Owner raster upload only with Access and CSRF', async () => {
    const put = vi.fn(async () => ({}))
    const mediaEnv = { ...env, PROMO_MEDIA: { put } as unknown as R2Bucket }
    const png = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0])
    const uploadHeaders = { ...headers, 'content-type': 'image/png', 'x-promo-media-kind': 'hero' }
    const owner = appFor('owner')
    const url = 'https://admin.test/api/admin/actions/promotion-media'
    const result = await owner.request(url, { method: 'POST', headers: uploadHeaders, body: png }, mediaEnv)
    expect(result.status).toBe(201)
    expect((await result.json() as { path: string }).path).toMatch(/^\/media\/promotions\/[0-9a-f-]{36}\.png$/)
    expect(put).toHaveBeenCalledTimes(1)
    for (const role of ['finance','operations','support','read_only'] as const) {
      expect((await appFor(role).request(url, { method: 'POST', headers: uploadHeaders, body: png }, mediaEnv)).status).toBe(403)
    }
    expect((await owner.request(url, { method: 'POST', headers: { ...uploadHeaders, 'x-csrf-token': 'wrong' }, body: png }, mediaEnv)).status).toBe(403)
    expect((await owner.request(url, { method: 'POST', headers: { ...uploadHeaders, 'content-type': 'image/svg+xml' }, body: '<svg/>' }, mediaEnv)).status).toBe(403)
    expect(put).toHaveBeenCalledTimes(1)
  })
  it('serves explicit campaign content only through the authenticated Owner Admin preview route', async () => {
    const campaign = { ...JSON.parse(body) as Record<string, unknown>, id: 1, version: 1, updatedAt: '2026-11-01T00:00:00.000Z' }
    services.list.mockResolvedValue({ campaigns: [campaign] } as never)
    services.preview.mockImplementation(async id => id === 1 ? ({ generatedAt: '2026-11-01T00:00:00.000Z', adminPreview: { campaignId: 1, campaignName: '11.11', state: 'DRAFT' }, campaign: { content: { products: [] } } } as never) : null)
    const url = 'https://admin.test/api/admin/home-promotions/1/preview'
    const owner = appFor('owner')
    const result = await owner.request(url, { headers }, env)
    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('private, no-store')
    expect(result.headers.get('content-security-policy')).toContain("img-src 'self' https://cash-ly.com https://ae01.alicdn.com https://ae-pic-a1.aliexpress-media.com data:;")
    expect(await result.json()).toMatchObject({ adminPreview: { campaignId: 1, state: 'DRAFT' }, campaign: { content: { products: [] } } })
    for (const role of ['finance','operations','support','read_only'] as const) {
      expect((await appFor(role).request(url, { headers }, env)).status).toBe(403)
    }
    expect((await owner.request('https://admin.test/api/admin/home-promotions/999/preview', { headers }, env)).status).toBe(404)
    expect((await owner.request(url, {}, env)).status).toBe(401)
  })
  it('publishes or unpublishes only through the explicit Owner-confirmed server action', async () => {
    const url = 'https://admin.test/api/admin/actions/home-promotions/1/publication'
    const owner = appFor('owner')
    const response = await owner.request(url, { method: 'POST', headers, body: JSON.stringify({ published: true }) }, env)
    expect(response.status).toBe(200)
    expect(services.publish).toHaveBeenCalledWith(1, true, 'owner-subject', env, undefined)
    const unpublish = await owner.request(url, { method: 'POST', headers, body: JSON.stringify({ published: false }) }, env)
    expect(unpublish.status).toBe(200)
    for (const role of ['finance','operations','support','read_only'] as const) {
      expect((await appFor(role).request(url, { method: 'POST', headers, body: JSON.stringify({ published: true }) }, env)).status).toBe(403)
    }
    expect((await owner.request(url, { method: 'POST', headers: { ...headers, 'x-csrf-token': 'invalid' }, body: JSON.stringify({ published: true }) }, env)).status).toBe(403)
    expect((await owner.request(url, { method: 'POST', headers, body: JSON.stringify({ published: 'yes' }) }, env)).status).toBe(400)
    expect((await owner.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, env)).status).toBe(401)
  })
  it('keeps AliExpress fetch read-only and restricts fetch, import, and campaign deletion to Owner', async () => {
    const owner=appFor('owner')
    const fetchUrl='https://admin.test/api/admin/actions/home-promotions/featured-promo/fetch'
    const fetchBody={promotionName:'11.11',categoryId:'',country:'DZ',currency:'USD',language:'EN',sort:'volumeDesc',pageCount:2,pageSize:50}
    const fetched=await owner.request(fetchUrl,{method:'POST',headers,body:JSON.stringify(fetchBody)},env)
    expect(fetched.status).toBe(200)
    expect(fetched.headers.get('cache-control')).toBe('private, no-store')
    expect(services.fetchFeatured).toHaveBeenCalledOnce()
    const importUrl='https://admin.test/api/admin/actions/home-promotions/7/featured-promo/import'
    const item=(await fetched.json() as {items:unknown[]}).items[0]
    expect((await owner.request(importUrl,{method:'POST',headers,body:JSON.stringify({expectedVersion:1,items:[item]})},env)).status).toBe(200)
    expect(services.importFeatured).toHaveBeenCalledWith(7,1,[item],'owner-subject',env)
    const deleteUrl='https://admin.test/api/admin/actions/home-promotions/7/delete'
    expect((await owner.request(deleteUrl,{method:'POST',headers,body:JSON.stringify({expectedVersion:1,confirmationName:'11.11'})},env)).status).toBe(200)
    expect(services.deleteCampaign).toHaveBeenCalledWith(7,1,'11.11','owner-subject',env)
    for(const role of ['finance','operations','support','read_only'] as const){
      const app=appFor(role)
      expect((await app.request(fetchUrl,{method:'POST',headers,body:JSON.stringify(fetchBody)},env)).status).toBe(403)
      expect((await app.request(importUrl,{method:'POST',headers,body:JSON.stringify({expectedVersion:1,items:[item]})},env)).status).toBe(403)
      expect((await app.request(deleteUrl,{method:'POST',headers,body:JSON.stringify({expectedVersion:1,confirmationName:'11.11'})},env)).status).toBe(403)
    }
    expect((await owner.request(fetchUrl,{method:'POST',headers,body:JSON.stringify({...fetchBody,pageSize:51})},env)).status).toBe(400)
    expect((await owner.request(fetchUrl,{method:'POST',headers:{...headers,'x-csrf-token':'bad'},body:JSON.stringify(fetchBody)},env)).status).toBe(403)
  })
  it('discovers Featured Promotions read-only and restricts discovery to Owner', async () => {
    const owner=appFor('owner')
    const url='https://admin.test/api/admin/actions/home-promotions/featured-promo/discover'
    const response=await owner.request(url,{method:'POST',headers,body:'{}'},env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.json()).toMatchObject({ok:true,promotions:[{promoName:'Promo A',promoDescription:'Description A',productCount:100}],providerResponseCode:'200',refreshedAt:expect.any(String)})
    expect(services.discoverFeatured).toHaveBeenCalledOnce()
    expect(services.discoverFeatured).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/i))
    for(const role of ['finance','operations','support','read_only'] as const){
      expect((await appFor(role).request(url,{method:'POST',headers,body:'{}'},env)).status).toBe(403)
    }
    expect((await owner.request(url,{method:'POST',headers:{...headers,'x-csrf-token':'bad'},body:'{}'},env)).status).toBe(403)
    expect((await owner.request(url,{method:'POST',headers},env)).status).toBe(400)
  })
  it('returns a safe structured provider error and performs no campaign or product writes', async () => {
    services.discoverFeatured.mockResolvedValueOnce({ ok:false, error: {
      stage:'provider_response', code:'featured_promo_provider_rejected', message:'AliExpress Featured Promotions request failed: provider code 12345 — Permission denied',
      providerResponseCode:'12345', providerResponseMessage:'Permission denied', requestId:'safe-request-id',
    } })
    const response=await appFor('owner').request('https://admin.test/api/admin/actions/home-promotions/featured-promo/discover',{method:'POST',headers,body:'{}'},env)
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ok:false,error:{code:'PROVIDER_PERMISSION_ERROR',message:expect.stringContaining('Permission denied'),correlationId:expect.stringMatching(/^[0-9a-f-]{36}$/i)}})
    expect(services.save).not.toHaveBeenCalled()
    expect(services.importFeatured).not.toHaveBeenCalled()
  })
  it('reports a missing Main service-binding RPC method as a safe configuration error', async () => {
    const response=await appFor('owner').request('https://admin.test/api/admin/actions/home-promotions/featured-promo/discover',{method:'POST',headers,body:'{}'}, { ...env, MAIN_WORKER: {} as never })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ok:false,error:{code:'MAIN_RPC_METHOD_UNAVAILABLE',message:expect.stringContaining('RPC method is not available')}})
  })
  it('calls the Owner-only Main RPC health method without calling AliExpress or querying campaigns', async () => {
    const url='https://admin.test/api/admin/actions/home-promotions/featured-promo/health'
    const response=await appFor('owner').request(url,{method:'POST',headers,body:'{}'},env)
    expect(response.status).toBe(200)
    const result=await response.json() as {ok:boolean;rpcReachable:boolean;methodAvailable:boolean;correlationId:string}
    expect(result).toMatchObject({ok:true,rpcReachable:true,methodAvailable:true,correlationId:expect.stringMatching(/^[0-9a-f-]{36}$/i)})
    expect(services.checkFeaturedPromoService).toHaveBeenCalledWith(result.correlationId)
    expect(services.discoverFeatured).not.toHaveBeenCalled()
    expect(services.list).not.toHaveBeenCalled()
    for(const role of ['finance','operations','support','read_only'] as const){
      expect((await appFor(role).request(url,{method:'POST',headers,body:'{}'},env)).status).toBe(403)
    }
  })
  it('reports a Main RPC throw distinctly from a provider response failure', async () => {
    services.discoverFeatured.mockRejectedValueOnce(new Error('remote RPC method unavailable'))
    const response=await appFor('owner').request('https://admin.test/api/admin/actions/home-promotions/featured-promo/discover',{method:'POST',headers,body:'{}'},env)
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ok:false,error:{code:'MAIN_RPC_CALL_FAILED',message:expect.stringContaining('RPC call failed'),correlationId:expect.stringMatching(/^[0-9a-f-]{36}$/i)}})
  })
})
