import { beforeEach, describe, expect, it, vi } from 'vitest'

const { markUsdtAllocationPaid } = vi.hoisted(() => ({ markUsdtAllocationPaid: vi.fn() }))
vi.mock('./server/allocation-paid-usdt', async original => ({
  ...await original<typeof import('./server/allocation-paid-usdt')>(), markUsdtAllocationPaid,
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
const url = 'https://admin.test/api/admin/actions/withdrawals/12/allocations/34/mark-paid-usdt'
const validBody = {
  idempotencyKey: 'payment-key-00000001', reason: 'External transfer confirmed',
  allocatedUsdConfirmation: '2.27', actualUsdtAmount: '2.27', externalReference: 'a'.repeat(64),
}
const body = JSON.stringify(validBody)
const identity = (groups: string[]) => async () => ({
  email: 'finance@example.test', subject: 'verified-access-subject', groups,
  issuedAt: Math.floor(Date.now() / 1000),
})
const fresh = vi.fn(async () => ({ authenticatedAt: Math.floor(Date.now() / 1000) }))

beforeEach(() => {
  fresh.mockClear()
  markUsdtAllocationPaid.mockReset().mockResolvedValue({
    resultCode: 'paid_recorded', resultingState: 'paid',
    paidAt: '2026-09-23T00:00:00Z', actualPayoutAmount: '2.27',
    actualPayoutCurrency: 'USDT', maskedExternalReference: '••••aaaaaa',
  })
})

describe('finance USDT allocation paid route', () => {
  it('records evidence after finance, HTTP-boundary, and recent-auth checks', async () => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(fresh).toHaveBeenCalledOnce()
    expect(markUsdtAllocationPaid).toHaveBeenCalledWith(expect.objectContaining({
      withdrawalId: 12, allocationId: 34, actorSubject: 'verified-access-subject',
      actorRole: 'finance', actualUsdtAmount: '2.27', allocatedUsdConfirmation: '2.27',
    }), expect.anything())
    expect(await response.json()).toMatchObject({ status: 'paid_recorded', resultingState: 'paid' })
  })

  it.each(['operations', 'support', 'read_only', 'unknown'])('denies %s before recent auth and database access', async role => {
    const response = await createAdminApp(identity([role]), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    expect(fresh).not.toHaveBeenCalled()
    expect(markUsdtAllocationPaid).not.toHaveBeenCalled()
  })

  it('requires a fresh Access authentication', async () => {
    const stale = vi.fn(async () => { throw new Error('stale') })
    const response = await createAdminApp(identity(['finance']), stale)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'recent_auth_required' })
    expect(markUsdtAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([
    [{ Origin: 'https://other.test' }, 403], [{ 'X-CSRF-Token': '' }, 403],
    [{ Cookie: 'CF_Authorization=aaa.bbb.ccc' }, 403], [{ 'Content-Type': 'text/plain' }, 403],
  ] as const)('enforces the action HTTP boundary %j', async (changes, status) => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers: { ...headers, ...changes }, body }, env)
    expect(response.status).toBe(status)
    expect(markUsdtAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([
    ['{}'], [JSON.stringify({ ...validBody, actor: 'fake' })],
    [JSON.stringify({ ...validBody, actualUsdtAmount: '2.27e0' })],
    [JSON.stringify({ ...validBody, externalReference: '<script>' })],
  ])('rejects malformed or untrusted body %s', async invalidBody => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body: invalidBody }, env)
    expect(response.status).toBe(400)
    expect(markUsdtAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([['not_found', 404], ['conflict', 409]] as const)('maps %s safely', async (resultCode, status) => {
    markUsdtAllocationPaid.mockResolvedValue({
      resultCode, resultingState: null, paidAt: null, actualPayoutAmount: null,
      actualPayoutCurrency: null, maskedExternalReference: null,
    })
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(status)
    expect(await response.text()).not.toContain('aaaaaaaa')
  })

  it('never logs the transaction reference or payout evidence', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(log.mock.calls.flat().join(' ')).not.toContain('a'.repeat(64))
    expect(log.mock.calls.flat().join(' ')).not.toContain('2.27')
    log.mockRestore()
  })
})
