import { beforeEach, describe, expect, it, vi } from 'vitest'

const { markAllocationFailed } = vi.hoisted(() => ({ markAllocationFailed: vi.fn() }))
vi.mock('./server/allocation-failed', async original => ({
  ...await original<typeof import('./server/allocation-failed')>(), markAllocationFailed,
}))

import { createAdminApp } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'read-only-unused', ADMIN_ACTIONS_DATABASE_URL: 'actions-unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
}
const headers: Record<string, string> = {
  'Cf-Access-Jwt-Assertion': 'test-token', 'Content-Type': 'application/json',
  Origin: 'https://admin.test',
  Cookie: 'CF_Authorization=aaa.bbb.ccc; admin_csrf=test-csrf',
  'X-CSRF-Token': 'test-csrf',
}
const url = 'https://admin.test/api/admin/actions/withdrawals/12/allocations/34/mark-failed'
const validBody = {
  idempotencyKey: 'failed-key-000000001',
  reason: 'Provider confirmed that no value was delivered',
  failureCategory: 'provider_rejected', confirmNoValueDelivered: true,
}
const body = JSON.stringify(validBody)
const identity = (groups: string[]) => async () => ({
  email: 'finance@example.test', subject: 'verified-access-subject', groups,
  issuedAt: Math.floor(Date.now() / 1000),
})
const fresh = vi.fn(async () => ({ authenticatedAt: Math.floor(Date.now() / 1000) }))

beforeEach(() => {
  fresh.mockClear()
  markAllocationFailed.mockReset().mockResolvedValue({
    resultCode: 'failed_recorded', resultingState: 'failed',
    failedAt: '2026-09-24T10:00:00Z', failureCategory: 'provider_rejected',
  })
})

describe('finance allocation failure route', () => {
  it('records confirmed unpaid only after finance, HTTP, and recent-auth checks', async () => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(fresh).toHaveBeenCalledOnce()
    expect(markAllocationFailed).toHaveBeenCalledWith(expect.objectContaining({
      withdrawalId: 12, allocationId: 34, actorSubject: 'verified-access-subject',
      actorRole: 'finance', failureCategory: 'provider_rejected',
      confirmNoValueDelivered: true,
    }), expect.anything())
    await expect(response.json()).resolves.toMatchObject({
      status: 'failed_recorded', resultingState: 'failed',
    })
  })

  it.each(['operations', 'support', 'read_only', 'unknown'])('denies %s', async role => {
    const response = await createAdminApp(identity([role]), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    expect(fresh).not.toHaveBeenCalled()
    expect(markAllocationFailed).not.toHaveBeenCalled()
  })

  it('denies stale or unverifiable Access authentication', async () => {
    const stale = vi.fn(async () => { throw new Error('stale') })
    const response = await createAdminApp(identity(['finance']), stale)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'recent_auth_required' })
    expect(markAllocationFailed).not.toHaveBeenCalled()
  })

  it.each([
    [{ Origin: 'https://other.test' }, 403], [{ 'X-CSRF-Token': '' }, 403],
    [{ Cookie: 'CF_Authorization=aaa.bbb.ccc' }, 403], [{ 'Content-Type': 'text/plain' }, 403],
  ] as const)('enforces the action HTTP boundary %j', async (changes, status) => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers: { ...headers, ...changes }, body }, env)
    expect(response.status).toBe(status)
    expect(markAllocationFailed).not.toHaveBeenCalled()
  })

  it.each([
    ['{}'], [JSON.stringify({ ...validBody, actor: 'fake' })],
    [JSON.stringify({ ...validBody, failureCategory: 'uncertain' })],
    [JSON.stringify({ ...validBody, failureCategory: 'timeout' })],
    [JSON.stringify({ ...validBody, confirmNoValueDelivered: false })],
    [JSON.stringify({ ...validBody, confirmNoValueDelivered: undefined })],
  ])('rejects malformed or uncertain input %s', async invalidBody => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body: invalidBody }, env)
    expect(response.status).toBe(400)
    expect(markAllocationFailed).not.toHaveBeenCalled()
  })

  it.each([['not_found', 404], ['conflict', 409]] as const)('maps %s safely', async (resultCode, status) => {
    markAllocationFailed.mockResolvedValue({
      resultCode, resultingState: null, failedAt: null, failureCategory: null,
    })
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(status)
  })

  it('logs no reason, destination, or identity token', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    const output = log.mock.calls.flat().join(' ')
    expect(output).not.toContain(validBody.reason)
    expect(output).not.toMatch(/wallet|phone|destination|test-token/i)
    log.mockRestore()
  })
})
