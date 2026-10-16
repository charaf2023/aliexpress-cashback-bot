import { beforeEach, describe, expect, it, vi } from 'vitest'

const services = vi.hoisted(() => ({
  list: vi.fn(async () => ({ campaigns: [] })),
  save: vi.fn(async () => ({ id: 1, version: 1 })),
  publish: vi.fn(async (id: number, published: boolean) => ({ ok: true as const, id, version: 2, published, summary: { campaignName: '11.11', startsAt: null, endsAt: null, realPublishedProducts: 0, categories: 8, tiles: 3, demoExcluded: 12, heroImageConfigured: true } })),
}))
vi.mock('./server/home-promotions', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/home-promotions')>(),
  listHomePromotions: services.list, saveHomePromotion: services.save, setHomePromotionPublished: services.publish,
}))
import { createAdminApp } from './worker'
import type { AdminActor } from './server/action-security'

const env = { ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'postgres://unit-fixture',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com', CF_ACCESS_AUD: 'test-audience', MAIN_WORKER: {} as never }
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
  it('issues a draft preview capability only to an authenticated Owner', async () => {
    const campaign = { ...JSON.parse(body) as Record<string, unknown>, id: 1, version: 1, updatedAt: '2026-11-01T00:00:00.000Z' }
    services.list.mockResolvedValue({ campaigns: [campaign] } as never)
    const put = vi.fn(async () => ({}))
    const previewEnv = { ...env, PROMO_MEDIA: { put } as unknown as R2Bucket }
    const url = 'https://admin.test/api/admin/actions/home-promotions/1/preview'
    const owner = appFor('owner')
    const result = await owner.request(url, { method: 'POST', headers, body: '{}' }, previewEnv)
    expect(result.status).toBe(200)
    expect((await result.json() as { token: string }).token).toMatch(/^[0-9a-f]{64}$/)
    expect(put).toHaveBeenCalledTimes(1)
    for (const role of ['finance','operations','support','read_only'] as const) {
      expect((await appFor(role).request(url, { method: 'POST', headers, body: '{}' }, previewEnv)).status).toBe(403)
    }
    expect((await owner.request(url, { method: 'POST', headers: { ...headers, 'x-csrf-token': 'invalid' }, body: '{}' }, previewEnv)).status).toBe(403)
    expect((await owner.request('https://admin.test/api/admin/actions/home-promotions/999/preview', { method: 'POST', headers, body: '{}' }, previewEnv)).status).toBe(404)
    expect((await owner.request(url, { method: 'POST', headers: { ...headers, 'Cf-Access-Jwt-Assertion': '' }, body: '{}' }, previewEnv)).status).toBe(401)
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
})
