import { beforeEach, describe, expect, it, vi } from 'vitest'

const services = vi.hoisted(() => ({
  list: vi.fn(async () => ({ items: [], page: 1, total: 0, totalPages: 1 })),
  history: vi.fn(async () => ({ items: [] })),
  create: vi.fn(async () => ({ result_code: 'created', principal_id: 7, version: 1 })),
  change: vi.fn(async () => ({ result_code: 'changed', resulting_role: 'support', resulting_state: 'active', version: 2 })),
}))
vi.mock('./server/team-roles', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/team-roles')>(),
  listAdminTeamMembers: services.list,
  listAdminTeamHistory: services.history,
  createAdminTeamMember: services.create,
  changeAdminTeamMember: services.change,
}))

import { createAdminApp } from './worker'
import type { AdminActor } from './server/action-security'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  ADMIN_ACTIONS_DATABASE_URL: 'postgres://unit-fixture',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
  MAIN_WORKER: {} as never,
}
const verified = async () => ({ email: 'owner@example.test', subject: 'owner-subject', groups: [], issuedAt: null })
const identity = async (_request: Request, value: Awaited<ReturnType<typeof verified>>) => value
const actor = (role: AdminActor['roles'][number]): AdminActor => ({ subject: `${role}-subject`, email: `${role}@example.test`, roles: [role], authenticatedAt: null })
const headers = {
  'Cf-Access-Jwt-Assertion': 'verified-token', 'content-type': 'application/json',
  origin: 'https://admin.test', cookie: 'admin_csrf=test-csrf', 'x-csrf-token': 'test-csrf',
}
const body = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  email: 'member@example.test', role: 'support', reason: 'Team coverage',
  confirmed: true, idempotencyKey: 'team-request-123456', ...overrides,
})

describe('Admin Team & Roles HTTP authorization', () => {
  beforeEach(() => vi.clearAllMocks())

  it('denies unknown, pending, and disabled principals after valid Access authentication', async () => {
    for (const unresolved of [null, null, null]) {
      const app = createAdminApp(verified, async () => ({ verifiedAt: Date.now() }) as never, identity as never, async () => unresolved, true)
      expect((await app.request('https://admin.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': 'verified-token' } }, env)).status).toBe(403)
    }
  })

  it('fails closed when the production authorization database binding is unavailable', async () => {
    const app = createAdminApp(verified, undefined, identity as never, async () => actor('owner'), true)
    const response = await app.request('https://admin.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': 'verified-token' } }, {
      ...env, DATABASE_URL: 'postgres://read-only-production', CF_ACCESS_TEAM_DOMAIN: 'https://cashly-production.cloudflareaccess.com', ADMIN_ACTIONS_DATABASE_URL: undefined,
    })
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ error: 'authorization_unavailable' })
  })

  it('allows Owner to read the bounded team list and denies non-Owners', async () => {
    const ownerApp = createAdminApp(verified, undefined, identity as never, async () => actor('owner'), true)
    expect((await ownerApp.request('https://admin.test/api/admin/team?page=1', { headers }, env)).status).toBe(200)
    expect(services.list).toHaveBeenCalledWith(1, expect.anything())
    const financeApp = createAdminApp(verified, undefined, identity as never, async () => actor('finance'), true)
    expect((await financeApp.request('https://admin.test/api/admin/team?page=1', { headers }, env)).status).toBe(403)
  })

  it('enforces Origin, CSRF, body caps, confirmation, reason, and Owner capability', async () => {
    const app = createAdminApp(verified, undefined, identity as never, async () => actor('owner'), true)
    expect((await app.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'verified-token', 'content-type': 'application/json' }, body: body() }, env)).status).toBe(403)
    expect((await app.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers: { ...headers, 'content-length': '4097' }, body: '{}' }, env)).status).toBe(413)
    expect((await app.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers, body: body({ reason: '' }) }, env)).status).toBe(400)
    const supportApp = createAdminApp(verified, undefined, identity as never, async () => actor('support'), true)
    expect((await supportApp.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers, body: body() }, env)).status).toBe(403)
    expect(services.create).not.toHaveBeenCalled()
  })

  it('creates a pending member once and requires recent Access authentication for Owner grants', async () => {
    const recent = vi.fn(async () => ({ verifiedAt: Date.now() }))
    const app = createAdminApp(verified, recent as never, identity as never, async () => actor('owner'), true)
    const created = await app.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers, body: body() }, env)
    expect(created.status).toBe(200)
    expect(services.create).toHaveBeenCalledTimes(1)
    const ownerGrant = await app.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers, body: body({ role: 'owner' }) }, env)
    expect(ownerGrant.status).toBe(200)
    expect(recent).toHaveBeenCalledTimes(1)
    const staleAuth = createAdminApp(verified, async () => { throw new Error('stale') }, identity as never, async () => actor('owner'), true)
    expect((await staleAuth.request('https://admin.test/api/admin/actions/team', { method: 'POST', headers, body: body({ role: 'owner' }) }, env)).status).toBe(403)
  })

  it('returns safe conflicts for stale versions and last-Owner protection', async () => {
    services.change.mockResolvedValueOnce({ result_code: 'stale', resulting_role: 'owner', resulting_state: 'active', version: 4 })
    const app = createAdminApp(verified, undefined, identity as never, async () => actor('owner'), true)
    const changeBody = JSON.stringify({ action: 'disable', role: null, expectedVersion: 3, reason: 'Staff departure', confirmed: true, idempotencyKey: 'team-change-123456' })
    const stale = await app.request('https://admin.test/api/admin/actions/team/7', { method: 'POST', headers, body: changeBody }, env)
    expect(stale.status).toBe(409)
    services.change.mockResolvedValueOnce({ result_code: 'last_owner', resulting_role: 'owner', resulting_state: 'active', version: 4 })
    const last = await app.request('https://admin.test/api/admin/actions/team/7', { method: 'POST', headers, body: changeBody }, env)
    expect(last.status).toBe(409)
    await expect(last.json()).resolves.toEqual({ error: 'last_owner' })
  })
})
