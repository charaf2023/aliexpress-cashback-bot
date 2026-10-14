import { describe, expect, it, vi } from 'vitest'

const { listOperationalNotifications } = vi.hoisted(() => ({ listOperationalNotifications: vi.fn(async () => ({ items: [], page: 1, limit: 25, total: 0 })) }))
vi.mock('./server/notification-operations-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./server/notification-operations-service')>()
  return {
    ...actual,
    getNotificationMetrics: vi.fn(async () => ({ pending:1,sending:2,sent:3,failed:4,retryable:1,manualRetryUsed:1,staleLocks:0,sentLast24Hours:2,staleLockMinutes:10,automaticRetryCeiling:8 })),
    listOperationalNotifications,
  }
})
vi.mock('./server/notification-read-service', () => ({ getNotificationDetail: vi.fn(async () => null), listNotificationActionAudit: vi.fn(async () => []) }))
vi.mock('./server/notification-actions', () => ({ retryFailedNotification: vi.fn(), acknowledgeFailedNotification: vi.fn() }))

import { createAdminApp } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
}
const verified = async () => ({ email:'admin@example.test',subject:'admin',groups:['read_only'],issuedAt:null })
const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }

describe('notification operations routes', () => {
  it('returns protected operational metrics', async () => {
    const response = await createAdminApp(verified).request('https://admin.test/api/admin/notification-metrics', { headers }, env)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ pending:1, failed:4, automaticRetryCeiling:8 })
  })

  it('passes validated safe filters to the list service', async () => {
    const response = await createAdminApp(verified).request('https://admin.test/api/admin/notifications?status=failed&retry=eligible&manualRetry=unused&stale=false&page=1&limit=25', { headers }, env)
    expect(response.status).toBe(200)
    expect(listOperationalNotifications).toHaveBeenCalledWith(expect.objectContaining({ status:'failed',retry:'eligible',manualRetry:'unused',stale:'false' }), 'admin', expect.anything())
  })

  it('rejects unsafe notification searches', async () => {
    const response = await createAdminApp(verified).request('https://admin.test/api/admin/notifications?search=customer-data', { headers }, env)
    expect(response.status).toBe(400)
  })
})
