import { beforeEach, describe, expect, it, vi } from 'vitest'

const { markMobileAllocationPaid } = vi.hoisted(() => ({ markMobileAllocationPaid: vi.fn() }))
vi.mock('./server/allocation-paid-mobile', async original => ({
  ...await original<typeof import('./server/allocation-paid-mobile')>(), markMobileAllocationPaid,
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
const url = 'https://admin.test/api/admin/actions/withdrawals/12/allocations/34/mark-paid-mobile'
const validBody = {
  idempotencyKey: 'mobile-paid-key-000001', reason: 'External top-up confirmed',
  allocatedUsdConfirmation: '8.00', usdToDzdRate: '265',
  rateSource: 'Synthetic operator quote', rateQuotedAt: '2026-09-23T10:00:00Z',
  actualDzdAmount: '2120.00', externalReference: 'SAFE-REFERENCE-001',
  confirmedExternalTopup: true,
}
const body = JSON.stringify(validBody)
const identity = (groups: string[]) => async () => ({
  email: 'finance@example.test', subject: 'verified-access-subject', groups,
  issuedAt: Math.floor(Date.now() / 1000),
})
const fresh = vi.fn(async () => ({ authenticatedAt: Math.floor(Date.now() / 1000) }))

beforeEach(() => {
  fresh.mockClear()
  markMobileAllocationPaid.mockReset().mockResolvedValue({
    resultCode: 'paid_recorded', resultingState: 'paid', paidAt: '2026-09-23T10:01:00Z',
    actualPayoutAmount: '2120', actualPayoutCurrency: 'DZD', exchangeRate: '265',
    exchangeRateSource: 'Synthetic operator quote', exchangeRateQuotedAt: '2026-09-23T10:00:00Z',
    maskedExternalReference: '••••CE-001',
  })
})

describe('finance mobile allocation paid route', () => {
  it('records evidence after finance, HTTP-boundary, and recent-auth checks', async () => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(fresh).toHaveBeenCalledOnce()
    expect(markMobileAllocationPaid).toHaveBeenCalledWith(expect.objectContaining({
      withdrawalId: 12, allocationId: 34, actorSubject: 'verified-access-subject',
      actorRole: 'finance', actualDzdAmount: '2120.00', usdToDzdRate: '265',
      confirmedExternalTopup: true,
    }), expect.anything())
    await expect(response.json()).resolves.toMatchObject({
      status: 'paid_recorded', resultingState: 'paid', actualPayoutCurrency: 'DZD',
    })
  })

  it.each(['operations', 'support', 'read_only', 'unknown'])('denies %s', async role => {
    const response = await createAdminApp(identity([role]), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    expect(fresh).not.toHaveBeenCalled()
    expect(markMobileAllocationPaid).not.toHaveBeenCalled()
  })

  it('requires a fresh Access authentication', async () => {
    const stale = vi.fn(async () => { throw new Error('stale') })
    const response = await createAdminApp(identity(['finance']), stale)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'recent_auth_required' })
    expect(markMobileAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([
    [{ Origin: 'https://other.test' }, 403], [{ 'X-CSRF-Token': '' }, 403],
    [{ Cookie: 'CF_Authorization=aaa.bbb.ccc' }, 403], [{ 'Content-Type': 'text/plain' }, 403],
  ] as const)('enforces the action HTTP boundary %j', async (changes, status) => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers: { ...headers, ...changes }, body }, env)
    expect(response.status).toBe(status)
    expect(markMobileAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([
    ['{}'], [JSON.stringify({ ...validBody, actor: 'fake' })],
    [JSON.stringify({ ...validBody, usdToDzdRate: '2.65e2' })],
    [JSON.stringify({ ...validBody, actualDzdAmount: '2120.001' })],
    [JSON.stringify({ ...validBody, confirmedExternalTopup: false })],
  ])('rejects malformed or untrusted body %s', async invalidBody => {
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body: invalidBody }, env)
    expect(response.status).toBe(400)
    expect(markMobileAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([['not_found', 404], ['conflict', 409]] as const)('maps %s safely', async (resultCode, status) => {
    markMobileAllocationPaid.mockResolvedValue({
      resultCode, resultingState: null, paidAt: null, actualPayoutAmount: null,
      actualPayoutCurrency: null, exchangeRate: null, exchangeRateSource: null,
      exchangeRateQuotedAt: null, maskedExternalReference: null,
    })
    const response = await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(status)
    expect(await response.text()).not.toContain('SAFE-REFERENCE-001')
  })

  it('never logs payout evidence, operator destination, or provider reference', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await createAdminApp(identity(['finance']), fresh)
      .request(url, { method: 'POST', headers, body }, env)
    const output = log.mock.calls.flat().join(' ')
    expect(output).not.toMatch(/2120|265|SAFE-REFERENCE|phone|operator/i)
    log.mockRestore()
  })
})
