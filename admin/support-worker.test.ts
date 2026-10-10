import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), reply: vi.fn(), state: vi.fn(),
}))

vi.mock('./server/support', async () => {
  const actual = await vi.importActual<typeof import('./server/support')>('./server/support')
  return {
    ...actual,
    listAdminSupportTickets: mocks.list,
    getAdminSupportTicket: mocks.get,
    adminSupportReply: mocks.reply,
    adminSupportState: mocks.state,
  }
})

import { createAdminApp } from './worker'

const identity = (role: string) => async () => ({
  email: 'operator@example.test', subject: 'verified-access-subject', groups: [role], issuedAt: null,
})
const headers: Record<string, string> = {
  'Cf-Access-Jwt-Assertion': 'test-token', 'Content-Type': 'application/json',
  Origin: 'https://admin.test', Cookie: 'admin_csrf=test-csrf', 'X-CSRF-Token': 'test-csrf',
}
const kickSupportDelivery = vi.fn()
const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused',
  MAIN_WORKER: { kickSupportDelivery },
}
const reference = '10000000-0000-4000-8000-000000000001'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.list.mockResolvedValue({ items: [], page: 1, total: 0, totalPages: 1 })
  mocks.get.mockResolvedValue({ ticket: { reference, status: 'waiting_staff' }, messages: [] })
  mocks.reply.mockResolvedValue({ result_code: 'replied', resulting_status: 'waiting_customer', message_sequence: 12 })
  mocks.state.mockResolvedValue({ result_code: 'closed', resulting_status: 'closed' })
  kickSupportDelivery.mockResolvedValue({ queued: true })
})

describe('Admin unified Support routes', () => {
  it.each(['read_only', 'support', 'operations'])('allows %s to view bounded inbox and conversation', async role => {
    const app = createAdminApp(identity(role))
    expect((await app.request('https://admin.test/api/admin/support?status=active&limit=25', { headers }, env)).status).toBe(200)
    expect((await app.request(`https://admin.test/api/admin/support/${reference}?after=0`, { headers }, env)).status).toBe(200)
    expect(mocks.list).toHaveBeenCalledOnce()
    expect(mocks.get).toHaveBeenCalledWith(reference, 0, env)
  })

  it.each(['support', 'operations'])('allows authorized %s to append one canonical reply and kick delivery', async role => {
    const response = await createAdminApp(identity(role)).request(
      `https://admin.test/api/admin/actions/support/${reference}/reply`,
      { method: 'POST', headers, body: JSON.stringify({ message: 'We are checking this for you.', idempotencyKey: 'support-reply-key-0001' }) }, env,
    )
    expect(response.status).toBe(200)
    expect(mocks.reply).toHaveBeenCalledOnce()
    expect(kickSupportDelivery).toHaveBeenCalledOnce()
  })

  it('keeps read-only and finance roles out of support mutations', async () => {
    for (const role of ['read_only', 'finance']) {
      const response = await createAdminApp(identity(role)).request(
        `https://admin.test/api/admin/actions/support/${reference}/reply`,
        { method: 'POST', headers, body: JSON.stringify({ message: 'No', idempotencyKey: 'support-reply-key-0002' }) }, env,
      )
      expect(response.status).toBe(403)
    }
    expect(mocks.reply).not.toHaveBeenCalled()
  })

  it('keeps the canonical Admin reply successful when Telegram delivery is unavailable', async () => {
    kickSupportDelivery.mockRejectedValueOnce(new Error('telegram unavailable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await createAdminApp(identity('support')).request(
      `https://admin.test/api/admin/actions/support/${reference}/reply`,
      { method: 'POST', headers, body: JSON.stringify({ message: 'Saved canonical reply', idempotencyKey: 'support-reply-key-0004' }) }, env,
    )
    expect(response.status).toBe(200)
    expect(mocks.reply).toHaveBeenCalledOnce()
    await Promise.resolve()
    expect(error.mock.calls.flat().join(' ')).not.toContain('telegram unavailable')
    error.mockRestore()
  })

  it.each(['close', 'reopen'] as const)('requires reason and confirmation to %s without recent authentication', async action => {
    const recent = vi.fn()
    const response = await createAdminApp(identity('operations'), recent).request(
      `https://admin.test/api/admin/actions/support/${reference}/${action}`,
      { method: 'POST', headers, body: JSON.stringify({ reason: 'Customer request resolved', idempotencyKey: `support-${action}-key-0001`, confirmed: true }) }, env,
    )
    expect(response.status).toBe(200)
    expect(mocks.state).toHaveBeenCalledWith(action, reference, expect.anything(), expect.objectContaining({ role: 'operations' }), env)
    expect(recent).not.toHaveBeenCalled()
  })

  it('preserves Origin, CSRF, body validation, and does not kick delivery after rejection', async () => {
    const app = createAdminApp(identity('support'))
    for (const request of [
      { headers: { ...headers, Origin: 'https://evil.test' }, body: { message: 'Help', idempotencyKey: 'support-reply-key-0003' } },
      { headers: { ...headers, 'X-CSRF-Token': 'wrong' }, body: { message: 'Help', idempotencyKey: 'support-reply-key-0003' } },
      { headers, body: { message: '', idempotencyKey: 'support-reply-key-0003' } },
    ]) {
      const response = await app.request(`https://admin.test/api/admin/actions/support/${reference}/reply`, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body) }, env)
      expect([400, 403]).toContain(response.status)
    }
    expect(mocks.reply).not.toHaveBeenCalled()
    expect(kickSupportDelivery).not.toHaveBeenCalled()
  })
})
