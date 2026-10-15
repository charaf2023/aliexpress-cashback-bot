import { beforeEach, describe, expect, it, vi } from 'vitest'

const services = vi.hoisted(() => ({
  list: vi.fn(async () => ({ campaigns: [] })),
  save: vi.fn(async () => ({ id: 1, version: 1 })),
}))
vi.mock('./server/home-promotions', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/home-promotions')>(),
  listHomePromotions: services.list, saveHomePromotion: services.save,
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
})
