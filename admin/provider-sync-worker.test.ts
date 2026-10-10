import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAdminApp } from './worker'

const syncNow = vi.fn()
const getFeatureControlDecision = vi.fn()
const fresh = vi.fn(async () => ({ authenticatedAt: Math.floor(Date.now() / 1000) }))
const url = 'https://admin.test/api/admin/actions/provider/sync'
const headers: Record<string, string> = {
  'Cf-Access-Jwt-Assertion': 'test-token',
  'Content-Type': 'application/json',
  Origin: 'https://admin.test',
  Cookie: 'admin_csrf=test-csrf',
  'X-CSRF-Token': 'test-csrf',
}
const validBody = {
  idempotencyKey: 'provider-sync-key-00001',
  reason: 'Refresh current AliExpress reporting windows',
  confirmSync: true,
}
const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  ADMIN_ACTIONS_DATABASE_URL: 'unused',
  ALIEXPRESS_APP_KEY: 'unused',
  ALIEXPRESS_APP_SECRET: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  MAIN_WORKER: { syncNow, getFeatureControlDecision },
}
const identity = (groups: string[]) => async () => ({
  email: 'operator@example.test',
  subject: 'verified-access-subject',
  groups,
  issuedAt: Math.floor(Date.now() / 1000),
})

beforeEach(() => {
  fresh.mockClear()
  syncNow.mockReset().mockResolvedValue({ status: 'completed', summaries: [] })
  getFeatureControlDecision.mockReset().mockResolvedValue({ featureId: 'MANUAL_FULL_SYNC', enabled: true })
})

describe('manual AliExpress synchronization route', () => {
  it.each(['operations', 'finance'])('allows an authorized %s operator without recent auth', async (role) => {
    const response = await createAdminApp(identity([role]), fresh).request(url, {
      method: 'POST', headers, body: JSON.stringify(validBody),
    }, env)
    expect(response.status).toBe(200)
    expect(fresh).not.toHaveBeenCalled()
    expect(syncNow).toHaveBeenCalledOnce()
    await expect(response.json()).resolves.toMatchObject({ status: 'completed' })
  })

  it.each(['support', 'read_only', 'unknown'])('rejects unauthorized %s capability', async (role) => {
    const response = await createAdminApp(identity([role]), fresh).request(url, {
      method: 'POST', headers, body: JSON.stringify(validBody),
    }, env)
    expect(response.status).toBe(403)
    expect(syncNow).not.toHaveBeenCalled()
  })

  it('rejects a request without valid Cloudflare Access authentication', async () => {
    const response = await createAdminApp(async () => { throw new Error('unauthenticated') }, fresh)
      .request(url, { method: 'POST', headers, body: JSON.stringify(validBody) }, env)
    expect(response.status).toBe(401)
    expect(syncNow).not.toHaveBeenCalled()
  })

  it.each([
    {},
    { ...validBody, reason: '' },
    { ...validBody, confirmSync: false },
    { ...validBody, idempotencyKey: 'short' },
  ])('requires a valid reason and explicit confirmation %#', async (body) => {
    const response = await createAdminApp(identity(['operations']), fresh).request(url, {
      method: 'POST', headers, body: JSON.stringify(body),
    }, env)
    expect(response.status).toBe(400)
    expect(syncNow).not.toHaveBeenCalled()
  })

  it('returns a friendly conflict when synchronization already owns the shared lease', async () => {
    syncNow.mockResolvedValue({ status: 'already_running', summaries: [] })
    const response = await createAdminApp(identity(['operations']), fresh).request(url, {
      method: 'POST', headers, body: JSON.stringify(validBody),
    }, env)
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ error: 'already_running' })
  })

  it('returns a safe 503 without invoking the shared sync when manual sync is disabled', async () => {
    getFeatureControlDecision.mockResolvedValue({ featureId: 'MANUAL_FULL_SYNC', enabled: false })
    const response = await createAdminApp(identity(['operations']), fresh).request(url, {
      method: 'POST', headers, body: JSON.stringify(validBody),
    }, env)
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ error: 'feature_temporarily_unavailable' })
    expect(syncNow).not.toHaveBeenCalled()
  })

  it('records safe started and completed operational audit events with coarse counts', async () => {
    syncNow.mockResolvedValue({
      status: 'completed',
      summaries: [{
        ordersFetched: 3, ordersUpserted: 2, cashbackItemsCreated: 1,
        cashbackItemsSettledWaitingWithdrawal: 0, cashbackItemsCancelled: 0,
        cashbackItemsReversed: 0,
      }],
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const response = await createAdminApp(identity(['operations']), fresh).request(url, {
      method: 'POST', headers, body: JSON.stringify(validBody),
    }, env)
    expect(response.status).toBe(200)
    const output = log.mock.calls.flat().join(' ')
    expect(output).toContain('provider.sync')
    expect(output).toContain('started')
    expect(output).toContain('completed')
    expect(output).not.toMatch(/ALIEXPRESS_APP_SECRET|test-token/i)
    log.mockRestore()
  })
})
