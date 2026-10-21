import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { confirmFundingReceived } = vi.hoisted(() => ({ confirmFundingReceived: vi.fn() }))
vi.mock('./server/funding-actions', async original => ({
  ...await original<typeof import('./server/funding-actions')>(),
  confirmFundingReceived,
}))

import { createAdminApp } from './worker'

const url = 'https://admin.test/api/admin/actions/funding/12/confirm'
const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
}
const headers = {
  'Cf-Access-Jwt-Assertion': 'verified-token', 'Content-Type': 'application/json',
  Origin: 'https://admin.test', Cookie: 'admin_csrf=test-csrf', 'X-CSRF-Token': 'test-csrf',
}
const body = JSON.stringify({
  netReceivedAmount: '5.00', externalReference: 'verified-transfer', reason: 'Payment received',
  idempotencyKey: 'funding-confirmation-12345', confirmFundsReceived: true,
})
const identity = (groups: string[], issuedAt: number) => async () => ({
  email: 'finance@example.test', subject: 'finance-subject', groups, issuedAt,
})

beforeEach(() => {
  confirmFundingReceived.mockReset().mockResolvedValue({
    resultCode: 'confirmed', batchId: 12, status: 'confirmed', currency: 'USD',
    fundedTotal: '5.00', itemCount: 1, confirmedAt: '2026-10-20T00:00:00.000Z',
  })
})

describe('Admin financial action Access boundary without login-age step-up', () => {
  it.each([Math.floor(Date.now() / 1000), 1])('accepts a valid authorized Access identity with token issued at %s', async issuedAt => {
    const response = await createAdminApp(identity(['finance'], issuedAt)).request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(confirmFundingReceived).toHaveBeenCalledWith(expect.objectContaining({
      batchId: 12, netReceivedAmount: '5.00', actorSubject: 'finance-subject', confirmFundsReceived: true,
    }), expect.anything())
  })

  it('rejects missing and invalid Access assertions before the financial service', async () => {
    const app = createAdminApp(identity(['finance'], 1))
    expect((await app.request(url, { method: 'POST', headers: { ...headers, 'Cf-Access-Jwt-Assertion': '' }, body }, env)).status).toBe(401)
    expect((await createAdminApp(async () => { throw new Error('expired or invalid JWT') })
      .request(url, { method: 'POST', headers, body }, env)).status).toBe(401)
    expect(confirmFundingReceived).not.toHaveBeenCalled()
  })

  it.each(['operations', 'support', 'read_only', 'customer', 'unknown'])('rejects %s without the finance capability', async role => {
    const response = await createAdminApp(identity([role], 1)).request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(403)
    expect(confirmFundingReceived).not.toHaveBeenCalled()
  })

  it('rejects cross-origin, missing CSRF, and invalid financial confirmation', async () => {
    const app = createAdminApp(identity(['finance'], 1))
    expect((await app.request(url, { method: 'POST', headers: { ...headers, Origin: 'https://cash-ly.com' }, body }, env)).status).toBe(403)
    expect((await app.request(url, { method: 'POST', headers: { ...headers, 'X-CSRF-Token': '' }, body }, env)).status).toBe(403)
    expect((await app.request(url, { method: 'POST', headers, body: JSON.stringify({ ...JSON.parse(body), confirmFundsReceived: false }) }, env)).status).toBe(400)
    expect(confirmFundingReceived).not.toHaveBeenCalled()
  })

  it('keeps all Admin financial actions behind the common Access middleware without a recent-login gate', () => {
    const worker = readFileSync('admin/worker.ts', 'utf8')
    expect(worker).toContain("app.use('/api/admin/*'")
    expect(worker).toContain("const token = c.req.header('Cf-Access-Jwt-Assertion')")
    expect(worker).toContain('verifiedIdentity = await accessVerifier(token, c.env)')
    expect(worker).toContain("if (!isKnownAdminReader(actor)) return c.json({ error: 'forbidden' }, 403)")
    expect(worker).not.toMatch(/recentAuthVerifier|recent_auth_required/)
    expect(worker).not.toMatch(/app\.(?:post|put|patch|delete)\('https?:\/\/cash-ly\.com/)
  })
})
