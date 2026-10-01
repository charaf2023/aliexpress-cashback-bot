import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rejectWithdrawal } = vi.hoisted(() => ({ rejectWithdrawal: vi.fn() }))
vi.mock('./server/withdrawal-rejection', async original => ({
  ...await original<typeof import('./server/withdrawal-rejection')>(), rejectWithdrawal,
}))
import { createAdminApp } from './worker'

const env = { ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher, DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused' }
const headers: Record<string, string> = { 'Cf-Access-Jwt-Assertion': 'test-token', 'Content-Type': 'application/json', Origin: 'https://admin.test', Cookie: 'admin_csrf=test-csrf', 'X-CSRF-Token': 'test-csrf' }
const body = JSON.stringify({ idempotencyKey: 'reject-withdrawal-123456', reason: 'Customer request reviewed' })
const url = 'https://admin.test/api/admin/actions/withdrawals/12/reject'
const identity = (groups: string[]) => async () => ({ email: 'finance@example.test', subject: 'verified-subject', groups, issuedAt: null })

beforeEach(() => rejectWithdrawal.mockReset().mockResolvedValue({
  result_code: 'withdrawal_rejected', resulting_status: 'rejected',
  rejected_at: '2026-09-17T10:00:00Z', released_item_count: 2,
  released_amount_usd: '5.1250003', notification_queued: true,
}))

describe('reject withdrawal protected route', () => {
  it('allows finance using only verified actor identity', async () => {
    const response = await createAdminApp(identity(['finance'])).request(url, { method: 'POST', headers, body }, env)
    expect(response.status).toBe(200)
    expect(rejectWithdrawal).toHaveBeenCalledWith(expect.objectContaining({
      withdrawalId: 12, actorSubject: 'verified-subject', actorEmail: 'finance@example.test',
      actorRole: 'finance', reason: 'Customer request reviewed',
    }), expect.anything())
    expect(await response.json()).toEqual({
      status: 'withdrawal_rejected', withdrawalId: 12, resultingStatus: 'rejected',
      rejectedAt: '2026-09-17T10:00:00Z', releasedItemCount: 2,
      releasedAmountUsd: '5.1250003', notificationQueued: true,
    })
  })
  it.each(['read_only', 'support', 'operations', 'unknown'])('denies %s without executing function', async role => {
    expect((await createAdminApp(identity([role])).request(url, { method: 'POST', headers, body }, env)).status).toBe(403)
    expect(rejectWithdrawal).not.toHaveBeenCalled()
  })
  it('denies missing and invalid Access assertions', async () => {
    const missing = { ...headers }; delete missing['Cf-Access-Jwt-Assertion']
    expect((await createAdminApp(identity(['finance'])).request(url, { method: 'POST', headers: missing, body }, env)).status).toBe(401)
    expect((await createAdminApp(async () => { throw new Error('invalid JWT') }).request(url, { method: 'POST', headers, body }, env)).status).toBe(401)
    expect(rejectWithdrawal).not.toHaveBeenCalled()
  })
  it.each([
    { Origin: '' }, { Origin: 'https://other.test' }, { 'X-CSRF-Token': '' },
    { 'X-CSRF-Token': 'wrong' }, { Cookie: '' }, { 'Content-Type': 'text/plain' },
  ])('enforces HTTP security %j', async changes => {
    expect((await createAdminApp(identity(['finance'])).request(url, { method: 'POST', headers: { ...headers, ...changes }, body }, env)).status).toBe(403)
    expect(rejectWithdrawal).not.toHaveBeenCalled()
  })
  it.each(['GET', 'PATCH', 'DELETE', 'PUT'])('rejects non-POST %s', async method => {
    expect((await createAdminApp(identity(['finance'])).request(url, { method, headers }, env)).status).toBe(404)
    expect(rejectWithdrawal).not.toHaveBeenCalled()
  })
  it.each(['0', 'not-an-id', '2147483648'])('rejects malformed integer ID %s', async id => {
    expect((await createAdminApp(identity(['finance'])).request(url.replace('/12/', '/' + id + '/'), { method: 'POST', headers, body }, env)).status).toBe(400)
  })
  it.each(['{', '{}', JSON.stringify({ idempotencyKey: 'reject-withdrawal-123456', reason: 'Reason', actor: 'fake' })])('rejects malformed body %s', async invalidBody => {
    expect((await createAdminApp(identity(['finance'])).request(url, { method: 'POST', headers, body: invalidBody }, env)).status).toBe(400)
    expect(rejectWithdrawal).not.toHaveBeenCalled()
  })
  it.each([['not_found', 404], ['conflict', 409], ['duplicate', 200]] as const)('maps %s safely', async (code, status) => {
    rejectWithdrawal.mockResolvedValue({
      result_code: code, resulting_status: null, rejected_at: null,
      released_item_count: 0, released_amount_usd: null, notification_queued: false,
    })
    expect((await createAdminApp(identity(['finance'])).request(url, { method: 'POST', headers, body }, env)).status).toBe(status)
  })
  it('sanitizes database failures and preserves the original replay key', async () => {
    rejectWithdrawal.mockRejectedValueOnce(new Error('private database error')).mockResolvedValueOnce({
      result_code: 'duplicate', resulting_status: 'rejected', rejected_at: null,
      released_item_count: 0, released_amount_usd: null, notification_queued: false,
    })
    const app = createAdminApp(identity(['finance']))
    const failure = await app.request(url, { method: 'POST', headers, body }, env)
    expect(failure.status).toBe(503)
    expect(await failure.text()).not.toContain('private')
    expect((await app.request(url, { method: 'POST', headers, body }, env)).status).toBe(200)
    expect(rejectWithdrawal.mock.calls.map(call => call[0].idempotencyKey)).toEqual(['reject-withdrawal-123456', 'reject-withdrawal-123456'])
  })
})
