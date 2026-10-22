import { beforeEach, describe, expect, it, vi } from 'vitest'

const { markManualAllocationPaid } = vi.hoisted(() => ({ markManualAllocationPaid: vi.fn() }))
vi.mock('./server/allocation-paid-manual', async original => ({
  ...await original<typeof import('./server/allocation-paid-manual')>(), markManualAllocationPaid,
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
  Cookie: 'CF_Authorization=aaa.bbb.ccc; admin_csrf=test-csrf', 'X-CSRF-Token': 'test-csrf',
}
const url = 'https://admin.test/api/admin/actions/withdrawals/12/allocations/34/mark-paid-manual'
const validBody = {
  idempotencyKey: 'manual-paid-key-000001', reason: 'External transfer confirmed',
  allocatedUsdConfirmation: '8.00', actualAmount: '2120.00', payoutCurrency: 'DZD',
  usdToDzdRate: '265', rateSource: 'Synthetic operator quote', rateQuotedAt: '2026-09-23T10:00:00Z',
  externalReference: 'SAFE-MANUAL-REFERENCE-001', confirmedExternalPayment: true,
}
const identity = (groups: string[]) => async () => ({
  email: 'finance@example.test', subject: 'verified-access-subject', groups,
  issuedAt: Math.floor(Date.now() / 1000),
})

beforeEach(() => markManualAllocationPaid.mockReset().mockResolvedValue({
  resultCode: 'paid_recorded', resultingState: 'paid', paidAt: '2026-09-23T10:01:00Z',
  actualPayoutAmount: '2120', actualPayoutCurrency: 'DZD', exchangeRate: '265',
  exchangeRateSource: 'Synthetic operator quote', exchangeRateQuotedAt: '2026-09-23T10:00:00Z',
  maskedExternalReference: '••••CE-001',
}))

describe('finance manual payout completion route', () => {
  it('requires verified Access identity and finance capability before recording evidence', async () => {
    const response = await createAdminApp(identity(['finance']))
      .request(url, { method: 'POST', headers, body: JSON.stringify(validBody) }, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(markManualAllocationPaid).toHaveBeenCalledWith(expect.objectContaining({
      withdrawalId: 12, allocationId: 34, actorSubject: 'verified-access-subject',
      actorRole: 'finance', payoutCurrency: 'DZD', confirmedExternalPayment: true,
    }), expect.anything())
  })

  it.each(['operations', 'support', 'read_only', 'unknown'])('denies %s', async role => {
    expect((await createAdminApp(identity([role]))
      .request(url, { method: 'POST', headers, body: JSON.stringify(validBody) }, env)).status).toBe(403)
    expect(markManualAllocationPaid).not.toHaveBeenCalled()
  })

  it.each([
    { Origin: 'https://other.test' }, { 'X-CSRF-Token': '' },
    { Cookie: 'CF_Authorization=aaa.bbb.ccc' }, { 'Content-Type': 'text/plain' },
  ])('preserves CSRF and origin protections %j', async change => {
    expect((await createAdminApp(identity(['finance']))
      .request(url, { method: 'POST', headers: { ...headers, ...change }, body: JSON.stringify(validBody) }, env)).status).toBe(403)
    expect(markManualAllocationPaid).not.toHaveBeenCalled()
  })

  it('rejects unsupported currency and missing evidence before reaching the action database', async () => {
    for (const body of [{ ...validBody, payoutCurrency: 'EUR' },
      { ...validBody, confirmedExternalPayment: false }, { ...validBody, rateSource: null }]) {
      expect((await createAdminApp(identity(['finance']))
        .request(url, { method: 'POST', headers, body: JSON.stringify(body) }, env)).status).toBe(400)
    }
    expect(markManualAllocationPaid).not.toHaveBeenCalled()
  })
})
