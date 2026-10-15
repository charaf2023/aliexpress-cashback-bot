import { describe, expect, it, vi } from 'vitest'
import { createAdminApp } from './worker'

vi.mock('./server/executive-dashboard-read-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./server/executive-dashboard-read-service')>()
  return { ...actual, getExecutiveDashboardData: (request: Parameters<typeof actual.getExecutiveDashboardFoundation>[0], actor: Parameters<typeof actual.getExecutiveDashboardFoundation>[1]) => actual.getExecutiveDashboardFoundation(request, actor) }
})

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
}
const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }
const identity = (role: string) => async () => ({
  email: `${role}@example.test`,
  subject: `${role}-subject`,
  groups: [role],
  issuedAt: null,
})

describe('executive dashboard API foundation', () => {
  it.each(['owner', 'finance'])('allows %s through business_analytics_view', async (role) => {
    const response = await createAdminApp(identity(role)).request(
      'https://admin.test/api/admin/dashboard/executive?preset=last_7_days&currency=USD',
      { headers },
      env,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store, private')
    const body = await response.json() as Record<string, unknown>
    expect(body).toMatchObject({
      period: { preset: 'last_7_days', kind: 'ROLLING', timezone: 'UTC' },
      coverage: { status: 'available' },
      businessPulse: { status: 'not_implemented_yet' },
    })
    expect(body).not.toHaveProperty('customerId')
    expect(body).not.toHaveProperty('orderId')
  })

  it.each(['operations', 'support', 'read_only'])('denies %s financial executive access', async (role) => {
    const response = await createAdminApp(identity(role)).request(
      'https://admin.test/api/admin/dashboard/executive?preset=today',
      { headers },
      env,
    )
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'forbidden' })
  })

  it('denies unauthenticated access', async () => {
    const response = await createAdminApp(identity('owner')).request(
      'https://admin.test/api/admin/dashboard/executive?preset=today',
      {},
      env,
    )
    expect(response.status).toBe(401)
  })

  it.each([
    'preset=custom',
    'preset=last_7_days&currency=usd',
    'preset=last_7_days&currency=USD%3BDROP',
    'preset=last_7_days&groupBy=customer_id',
  ])('rejects invalid or unbounded query input: %s', async (query) => {
    const response = await createAdminApp(identity('finance')).request(
      `https://admin.test/api/admin/dashboard/executive?${query}`,
      { headers },
      env,
    )
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: 'invalid_query' })
  })

  it.each(['POST', 'PATCH', 'DELETE'])('exposes no %s mutation route', async (method) => {
    const response = await createAdminApp(identity('owner')).request(
      'https://admin.test/api/admin/dashboard/executive',
      { method, headers },
      env,
    )
    expect(response.status).toBe(404)
  })
})
