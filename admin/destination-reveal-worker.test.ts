import { beforeEach, describe, expect, it, vi } from 'vitest'

const { revealWithdrawalAllocationDestination } = vi.hoisted(() => ({
  revealWithdrawalAllocationDestination: vi.fn(),
}))
vi.mock('./server/destination-reveal', async original => ({
  ...await original<typeof import('./server/destination-reveal')>(),
  revealWithdrawalAllocationDestination,
}))

import { createAdminApp } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'read-only-unused',
  ADMIN_ACTIONS_DATABASE_URL: 'actions-unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
}
const headers: Record<string, string> = {
  'Cf-Access-Jwt-Assertion': 'test-token',
  'Content-Type': 'application/json',
  Origin: 'https://admin.test',
  Cookie: 'CF_Authorization=aaa.bbb.ccc; admin_csrf=test-csrf',
  'X-CSRF-Token': 'test-csrf',
}
const url = 'https://admin.test/api/admin/actions/withdrawals/12/allocations/34/reveal-destination'
const body = JSON.stringify({ reason: 'Preparing external payout' })
const identity = (groups: string[]) => async () => ({
  email: 'finance@example.test',
  subject: 'verified-access-subject',
  groups,
  issuedAt: Math.floor(Date.now() / 1000),
})
const fresh = vi.fn(async () => ({ authenticatedAt: Math.floor(Date.now() / 1000) }))

beforeEach(() => {
  fresh.mockClear()
  revealWithdrawalAllocationDestination.mockReset().mockResolvedValue({
    resultCode: 'revealed',
    methodCode: 'usdt',
    destination: {
      type: 'usdt_wallet',
      walletAddress: 'SYNTHETIC-FULL-WALLET',
      walletNetwork: 'TRC20',
    },
  })
})

describe('finance destination reveal route', () => {
  it('returns a no-store destination only after finance and recent-auth checks', async () => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('pragma')).toBe('no-cache')
    expect(fresh).toHaveBeenCalledOnce()
    expect(revealWithdrawalAllocationDestination).toHaveBeenCalledWith(
      expect.objectContaining({
        withdrawalId: 12,
        allocationId: 34,
        actorSubject: 'verified-access-subject',
        actorRole: 'finance',
        reason: 'Preparing external payout',
      }),
      expect.anything(),
    )
    expect(await response.json()).toMatchObject({
      status: 'revealed',
      destination: { type: 'usdt_wallet', walletNetwork: 'TRC20' },
    })
  })

  it.each(['operations', 'support', 'read_only', 'unknown'])('denies %s before recent auth and database access', async role => {
    const response = await createAdminApp(identity([role]), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    expect(fresh).not.toHaveBeenCalled()
    expect(revealWithdrawalAllocationDestination).not.toHaveBeenCalled()
  })

  it('fails closed when recent authentication cannot be verified', async () => {
    const stale = vi.fn(async () => { throw new Error('stale') })
    const response = await createAdminApp(identity(['finance']), stale)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    expect(response.headers.get('cache-control')).toContain('no-store')
    await expect(response.json()).resolves.toEqual({ error: 'recent_auth_required' })
    expect(revealWithdrawalAllocationDestination).not.toHaveBeenCalled()
  })

  it.each([
    [{ Origin: 'https://other.test' }, 403],
    [{ 'X-CSRF-Token': '' }, 403],
    [{ Cookie: 'CF_Authorization=aaa.bbb.ccc' }, 403],
    [{ 'Content-Type': 'text/plain' }, 403],
  ] as const)('enforces the action HTTP boundary %j', async (changes, status) => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers: { ...headers, ...changes }, body }, env)
    expect(response.status).toBe(status)
    expect(revealWithdrawalAllocationDestination).not.toHaveBeenCalled()
  })

  it.each([
    ['{}', 400],
    [JSON.stringify({ reason: 'xx' }), 400],
    [JSON.stringify({ reason: 'Valid reason', actor: 'fake' }), 400],
  ] as const)('rejects untrusted or malformed body %s', async (invalidBody, status) => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body: invalidBody }, env)
    expect(response.status).toBe(status)
    expect(revealWithdrawalAllocationDestination).not.toHaveBeenCalled()
  })

  it.each([
    ['0', '34'], ['12', '0'], ['2147483648', '34'], ['12', 'not-an-id'],
  ])('rejects invalid identifiers %s/%s', async (withdrawalId, allocationId) => {
    const target = url.replace('/12/allocations/34/', '/' + withdrawalId + '/allocations/' + allocationId + '/')
    expect((await createAdminApp(identity(['finance']), fresh)
      .request(target, { method: 'POST', headers, body }, env)).status).toBe(400)
  })

  it.each([['not_found', 404], ['conflict', 409]] as const)('maps %s without leaking internal detail', async (resultCode, status) => {
    revealWithdrawalAllocationDestination.mockResolvedValue({
      resultCode, methodCode: null, destination: null,
    })
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(status)
    expect(await response.text()).not.toContain('SYNTHETIC')
  })

  it('never logs destination content', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(log.mock.calls.flat().join(' ')).not.toContain('SYNTHETIC-FULL-WALLET')
    log.mockRestore()
  })
})
