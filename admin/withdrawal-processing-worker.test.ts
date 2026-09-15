import { beforeEach, describe, expect, it, vi } from 'vitest'
const { startWithdrawalProcessing } = vi.hoisted(() => ({ startWithdrawalProcessing: vi.fn() }))
vi.mock('./server/withdrawal-processing', async original => ({
  ...await original<typeof import('./server/withdrawal-processing')>(), startWithdrawalProcessing,
}))
import { createAdminApp } from './worker'
const env = { ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher, DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }
const headers: Record<string, string> = { 'Cf-Access-Jwt-Assertion': 'test-token', 'Content-Type': 'application/json', Origin: 'https://admin.test', Cookie: 'admin_csrf=test-csrf', 'X-CSRF-Token': 'test-csrf' }
const body = JSON.stringify({ idempotencyKey: 'start-processing-123456', reason: 'Begin manual payout handling' })
const url = 'https://admin.test/api/admin/actions/withdrawals/12/start-processing'
const identity = (groups: string[]) => async () => ({ email: 'operator@example.test', subject: 'verified-subject', groups, issuedAt: null })
beforeEach(() => startWithdrawalProcessing.mockReset().mockResolvedValue({ result_code: 'processing_started', resulting_status: 'processing', processing_at: '2026-09-15T10:00:00Z' }))
describe('start withdrawal processing protected route', () => {
  it.each(['operations', 'finance'])('allows %s using only verified actor identity', async role => {
    const response = await createAdminApp(identity([role])).request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(startWithdrawalProcessing).toHaveBeenCalledWith(expect.objectContaining({ withdrawalId: 12, actorSubject: 'verified-subject', actorRole: role, reason: 'Begin manual payout handling' }), expect.anything())
    expect(await response.json()).toEqual({ status: 'processing_started', withdrawalId: 12, resultingStatus: 'processing', processingAt: '2026-09-15T10:00:00Z' })
  })
  it.each(['read_only', 'support', 'unknown'])('denies %s without executing function', async role => {
    expect((await createAdminApp(identity([role])).request(url, { method: 'POST', headers, body }, env)).status).toBe(403)
    expect(startWithdrawalProcessing).not.toHaveBeenCalled()
  })
  it('denies missing and invalid Access assertions', async () => {
    const missing = { ...headers }; delete missing['Cf-Access-Jwt-Assertion']
    expect((await createAdminApp(identity(['operations'])).request(url, { method: 'POST', headers: missing, body }, env)).status).toBe(403)
    expect((await createAdminApp(async () => { throw new Error('invalid JWT') }).request(url, { method: 'POST', headers, body }, env)).status).toBe(403)
    expect(startWithdrawalProcessing).not.toHaveBeenCalled()
  })
  it('accepts the CSRF cookie after the Access cookie using standard cookie separators', async () => {
    const response = await createAdminApp(identity(['operations'])).request(url, { method: 'POST', headers: { ...headers, Cookie: 'CF_Authorization=opaque-test-value; admin_csrf=test-csrf' }, body }, env)
    expect(response.status).toBe(200)
  })
  it.each([
    { Origin: '' }, { Origin: 'https://other.test' }, { 'X-CSRF-Token': '' },
    { 'X-CSRF-Token': 'wrong' }, { Cookie: '' }, { 'Content-Type': 'text/plain' },
  ])('enforces HTTP security %j', async changes => {
    expect((await createAdminApp(identity(['operations'])).request(url, { method: 'POST', headers: { ...headers, ...changes }, body }, env)).status).toBe(403)
    expect(startWithdrawalProcessing).not.toHaveBeenCalled()
  })
  it.each(['GET', 'PATCH', 'DELETE', 'PUT'])('rejects non-POST %s', async method => {
    expect((await createAdminApp(identity(['operations'])).request(url, { method, headers }, env)).status).toBe(404)
    expect(startWithdrawalProcessing).not.toHaveBeenCalled()
  })
  it.each(['0', 'not-an-id', '2147483648'])('rejects malformed integer ID %s', async id => {
    expect((await createAdminApp(identity(['operations'])).request(url.replace('/12/', '/' + id + '/'), { method: 'POST', headers, body }, env)).status).toBe(400)
  })
  it.each(['{', '{}', JSON.stringify({ idempotencyKey: 'start-processing-123456', reason: 'Reason', actor: 'fake' })])('rejects malformed body %s', async invalidBody => {
    expect((await createAdminApp(identity(['operations'])).request(url, { method: 'POST', headers, body: invalidBody }, env)).status).toBe(400)
    expect(startWithdrawalProcessing).not.toHaveBeenCalled()
  })
  it.each([['not_found', 404], ['conflict', 409], ['duplicate', 200]] as const)('maps %s safely', async (code, status) => {
    startWithdrawalProcessing.mockResolvedValue({ result_code: code, resulting_status: null, processing_at: null })
    expect((await createAdminApp(identity(['operations'])).request(url, { method: 'POST', headers, body }, env)).status).toBe(status)
  })
  it('sanitizes database failures and allows replay with the original key', async () => {
    startWithdrawalProcessing.mockRejectedValueOnce(new Error('private database error')).mockResolvedValueOnce({ result_code: 'duplicate', resulting_status: 'processing', processing_at: null })
    const app = createAdminApp(identity(['operations']))
    const failure = await app.request(url, { method: 'POST', headers, body }, env)
    expect(failure.status).toBe(503)
    expect(await failure.text()).not.toContain('private')
    expect((await app.request(url, { method: 'POST', headers, body }, env)).status).toBe(200)
    expect(startWithdrawalProcessing.mock.calls.map(call => call[0].idempotencyKey)).toEqual(['start-processing-123456', 'start-processing-123456'])
  })
})
