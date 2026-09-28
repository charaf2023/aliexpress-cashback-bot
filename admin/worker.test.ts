import { describe, expect, it, vi } from 'vitest'

vi.mock('./server/notification-actions', () => ({ retryFailedNotification: vi.fn(async () => ({ result_code: 'retry_scheduled', resulting_status: 'pending', resulting_attempt_count: 3 })) }))
vi.mock('./server/notification-read-service', () => ({
  getNotificationDetail: vi.fn(async (id:number) => id === 1 ? ({ id:1,eventType:'order_detected',status:'failed',createdAt:'2026-01-01T00:00:00.000Z',availableAt:'2026-01-01T00:00:00.000Z',deliveryAttempts:8,automaticRetryCeiling:8,automaticRetriesExhausted:true,manualRetryUsed:false,retryEligible:true,retryReason:'eligible',lastAttemptAt:null,failureCategory:'Delivery failed',lockState:'not_locked',lockedAt:null,staleLock:false,staleLockMinutes:10,sentAt:null }) : null),
  listNotificationActionAudit: vi.fn(async () => ([{ occurredAt:'2026-01-01T00:00:00.000Z',actor:'support@example.test',actorRole:'support',actionType:'notification.retry',requestId:'safe-request',reason:'delivery review',outcome:'completed',beforeState:'failed',afterState:'pending',errorCategory:null }]))
}))
import { ADMIN_ORDER_STATUSES, ADMIN_WITHDRAWAL_STATUSES } from './server/read-service'
import { createAdminApp, parsePageInput } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
}

const verified = async () => ({ email: 'admin@example.test', subject: 'admin', groups: [], issuedAt: null })
const support = async () => ({ email: 'support@example.test', subject: 'support', groups: ['support'], issuedAt: null })

describe('admin Worker hardening', () => {
  it('validates supported filters and pagination without passing arbitrary states', () => {
    expect(parsePageInput(
      new URL('https://admin.test/?page=2&limit=25&search=1005&status=pending&user=7'),
      { allowSearch: true, allowUser: true, statuses: ADMIN_ORDER_STATUSES },
    )).toEqual({ page: 2, limit: 25, search: '1005', status: 'pending', userId: 7 })
    expect(parsePageInput(
      new URL('https://admin.test/?status=not-real'),
      { statuses: ADMIN_WITHDRAWAL_STATUSES },
    )).toBeNull()
    expect(parsePageInput(new URL('https://admin.test/?limit=101'))).toBeNull()
    expect(parsePageInput(
      new URL('https://admin.test/?providerStatus=Invalid&cashbackState=paid&needsReview=true&syncAgeHours=48'),
      { allowOrderFilters: true },
    )).toMatchObject({ providerStatus:'Invalid',cashbackState:'paid',needsReview:true,syncAgeHours:48 })
    expect(parsePageInput(
      new URL('https://admin.test/?providerStatus=Forged'),
      { allowOrderFilters: true },
    )).toBeNull()
  })

  it('sets security headers on API responses', async () => {
    const response = await createAdminApp(verified).request('https://admin.test/api/health', {}, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects %s mutation routes', async (method) => {
    const response = await createAdminApp(verified).request(
      'https://admin.test/api/admin/settings',
      { method, headers: { 'Cf-Access-Jwt-Assertion': 'test-token' } },
      env,
    )
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toEqual({ error: 'not_found' })
  })
  it('fails closed for read-only actors and missing CSRF/origin', async () => {
    const denied = await createAdminApp(verified).request('https://admin.test/api/admin/actions/notifications/1/retry', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json', origin: 'https://admin.test', cookie: 'admin_csrf=t' }, body: JSON.stringify({ idempotencyKey: 'request-1234567890', reason: 'safe reason' }) }, env)
    expect(denied.status).toBe(403)
    const missing = await createAdminApp(support).request('https://admin.test/api/admin/actions/notifications/1/retry', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json' }, body: JSON.stringify({ idempotencyKey: 'request-1234567890', reason: 'safe reason' }) }, env)
    expect(missing.status).toBe(403)
  })

  it('returns safe notification detail and audit data through Access-protected GET routes', async () => {
    const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }
    const detail = await createAdminApp(verified).request('https://admin.test/api/admin/notifications/1', { headers }, env)
    expect(detail.status).toBe(200)
    await expect(detail.json()).resolves.not.toHaveProperty('payload')
    const audit = await createAdminApp(verified).request('https://admin.test/api/admin/notifications/1/audit', { headers }, env)
    expect(audit.status).toBe(200)
    const body = await audit.json() as {items:Array<Record<string,unknown>>}
    expect(body.items[0]).toMatchObject({ actionType:'notification.retry', reason:'delivery review' })
    expect(body.items[0]).not.toHaveProperty('destination')
  })

  it('returns the same safe 404 for missing notification detail and audit', async () => {
    const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/notifications/2', { headers }, env)).status).toBe(404)
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/notifications/2/audit', { headers }, env)).status).toBe(404)
  })

  it('accepts a support-authorized retry through the protected request contract', async () => {
    const response = await createAdminApp(support).request('https://admin.test/api/admin/actions/notifications/1/retry', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json', origin: 'https://admin.test', cookie: 'admin_csrf=test-csrf', 'x-csrf-token': 'test-csrf' }, body: JSON.stringify({ idempotencyKey: 'request-1234567890', reason: 'delivery review' }) }, { ...env, ADMIN_ACTIONS_DATABASE_URL: 'configured' })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ status: 'retry_scheduled', notificationId: 1 })
  })
})
