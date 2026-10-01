import { describe, expect, it, vi } from 'vitest'

const { acknowledgeFailedNotification } = vi.hoisted(() => ({
  acknowledgeFailedNotification: vi.fn(async () => ({ result_code: 'acknowledged', resulting_status: 'failed', acknowledged_at: '2026-09-14T10:00:00.000Z' })),
}))
vi.mock('./server/notification-actions', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/notification-actions')>(),
  acknowledgeFailedNotification,
}))

import { createAdminApp } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  ADMIN_ACTIONS_DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
}
const actionHeaders = {
  'Cf-Access-Jwt-Assertion': 'test-token',
  'Content-Type': 'application/json',
  Origin: 'https://admin.test',
  Cookie: 'admin_csrf=test-csrf',
  'X-CSRF-Token': 'test-csrf',
}
const body = JSON.stringify({ idempotencyKey: 'acknowledge-1234567890', reason: 'Reviewed terminal delivery failure' })
const identity = (groups: string[]) => async () => ({ email:'operator@example.test', subject:'verified-subject', groups, issuedAt:null })

describe('notification acknowledgement action route', () => {
  it.each([['support'], ['operations']])('allows %s and derives actor from Access', async (role) => {
    acknowledgeFailedNotification.mockClear()
    const response = await createAdminApp(identity([role])).request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:actionHeaders, body }, env)
    expect(response.status).toBe(200)
    expect(acknowledgeFailedNotification).toHaveBeenCalledWith(expect.objectContaining({ notificationId:12, actorSubject:'verified-subject', actorRole:role }), expect.anything())
  })

  it('denies read-only and missing Access identities', async () => {
    const denied = await createAdminApp(identity(['read_only'])).request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:actionHeaders, body }, env)
    expect(denied.status).toBe(403)
    const missing = await createAdminApp(identity(['support'])).request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:{ 'Content-Type':'application/json' }, body }, env)
    expect(missing.status).toBe(401)
  })

  it('enforces Origin, CSRF, Content-Type, identifiers, and request schema', async () => {
    const app = createAdminApp(identity(['support']))
    const noOrigin = { ...actionHeaders }; delete (noOrigin as Partial<typeof actionHeaders>).Origin
    const wrongCsrf = { ...actionHeaders, 'X-CSRF-Token':'wrong' }
    const wrongType = { ...actionHeaders, 'Content-Type':'text/plain' }
    expect((await app.request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:noOrigin, body }, env)).status).toBe(403)
    expect((await app.request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:wrongCsrf, body }, env)).status).toBe(403)
    expect((await app.request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:wrongType, body }, env)).status).toBe(403)
    expect((await app.request('https://admin.test/api/admin/actions/notifications/not-an-id/acknowledge', { method:'POST', headers:actionHeaders, body }, env)).status).toBe(400)
    expect((await app.request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:actionHeaders, body:JSON.stringify({ idempotencyKey:'short', reason:'ok', actor:'fake' }) }, env)).status).toBe(400)
  })

  it('maps missing and conflicting authoritative results safely', async () => {
    acknowledgeFailedNotification.mockResolvedValueOnce({ result_code:'not_found', resulting_status:null, acknowledged_at:null })
    const missing = await createAdminApp(identity(['support'])).request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:actionHeaders, body }, env)
    expect(missing.status).toBe(404)
    acknowledgeFailedNotification.mockResolvedValueOnce({ result_code:'already_acknowledged', resulting_status:'failed', acknowledged_at:null })
    const conflict = await createAdminApp(identity(['support'])).request('https://admin.test/api/admin/actions/notifications/12/acknowledge', { method:'POST', headers:actionHeaders, body }, env)
    expect(conflict.status).toBe(409)
  })
})
