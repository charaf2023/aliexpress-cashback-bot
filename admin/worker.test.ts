import { describe, expect, it } from 'vitest'
import { ADMIN_ORDER_STATUSES, ADMIN_WITHDRAWAL_STATUSES } from './server/read-service'
import { createAdminApp, parsePageInput } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
}

const verified = async () => ({ email: 'admin@example.test', subject: 'admin', groups: [], issuedAt: null })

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
})
