import { beforeEach, describe, expect, it, vi } from 'vitest'

const { listFeatureControls, changeFeatureControl } = vi.hoisted(() => ({
  listFeatureControls: vi.fn(),
  changeFeatureControl: vi.fn(),
}))

vi.mock('./server/feature-controls', async () => {
  const actual = await vi.importActual<typeof import('./server/feature-controls')>('./server/feature-controls')
  return { ...actual, listFeatureControls, changeFeatureControl }
})

import { createAdminApp } from './worker'

const url = 'https://admin.test/api/admin/actions/feature-controls/ORDER_CLAIM_SUBMISSION'
const headers: Record<string, string> = {
  'Cf-Access-Jwt-Assertion': 'test-token',
  'Content-Type': 'application/json',
  Origin: 'https://admin.test',
  Cookie: 'admin_csrf=test-csrf',
  'X-CSRF-Token': 'test-csrf',
}
const body = {
  featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7,
  idempotencyKey: 'feature-control-key-0001', reason: 'Pause new claims during incident review', confirmed: true,
  disableDuration: 'manual',
}
const refreshFeatureControls = vi.fn()
const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused', ADMIN_ACTIONS_DATABASE_URL: 'unused',
  MAIN_WORKER: { refreshFeatureControls },
}
const identity = (groups: string[]) => async () => ({
  email: 'operator@example.test', subject: 'verified-access-subject', groups, issuedAt: null,
})

beforeEach(() => {
  listFeatureControls.mockReset().mockResolvedValue([])
  changeFeatureControl.mockReset().mockResolvedValue({
    result_code: 'updated', feature_id: 'ORDER_CLAIM_SUBMISSION', enabled: false,
    version: 8, effective_at: '2026-10-09T20:00:00.000Z',
  })
  refreshFeatureControls.mockReset().mockResolvedValue({ refreshed: true, loadedAt: Date.now() })
})

describe('Admin System Controls routes', () => {
  it.each(['read_only', 'support', 'operations', 'finance'])('allows %s to view controls', async (role) => {
    const response = await createAdminApp(identity([role])).request(
      'https://admin.test/api/admin/feature-controls',
      { headers: { 'Cf-Access-Jwt-Assertion': 'test-token' } }, env,
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ canManage: ['operations', 'finance'].includes(role) })
  })

  it.each(['operations', 'finance'])('lets authorized %s change a control without recent auth', async (role) => {
    const recent = vi.fn()
    const response = await createAdminApp(identity([role]), recent).request(url, {
      method: 'POST', headers, body: JSON.stringify(body),
    }, env)
    expect(response.status).toBe(200)
    expect(recent).not.toHaveBeenCalled()
    expect(changeFeatureControl).toHaveBeenCalledWith(expect.objectContaining({
      featureId: 'ORDER_CLAIM_SUBMISSION', actorRole: role, reason: body.reason,
    }), env)
    expect(refreshFeatureControls).toHaveBeenCalledOnce()
  })

  it.each(['read_only', 'support', 'unknown'])('denies %s before mutation', async (role) => {
    const response = await createAdminApp(identity([role])).request(url, {
      method: 'POST', headers, body: JSON.stringify(body),
    }, env)
    expect(response.status).toBe(403)
    expect(changeFeatureControl).not.toHaveBeenCalled()
  })

  it('requires Origin, CSRF, reason, confirmation, and exact feature identity', async () => {
    for (const request of [
      { headers: { ...headers, Origin: 'https://evil.test' }, body },
      { headers: { ...headers, 'X-CSRF-Token': 'wrong' }, body },
      { headers, body: { ...body, reason: '' } },
      { headers, body: { ...body, confirmed: false } },
      { headers, body: { ...body, featureId: 'SHOP_LINK_GENERATION' } },
    ]) {
      const response = await createAdminApp(identity(['operations'])).request(url, {
        method: 'POST', headers: request.headers, body: JSON.stringify(request.body),
      }, env)
      expect([400, 403]).toContain(response.status)
    }
    expect(changeFeatureControl).not.toHaveBeenCalled()
  })

  it('keeps a committed update successful when explicit propagation is pending', async () => {
    refreshFeatureControls.mockRejectedValueOnce(new Error('service binding unavailable'))
    const response = await createAdminApp(identity(['operations'])).request(url, {
      method: 'POST', headers, body: JSON.stringify(body),
    }, env)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      propagation: 'pending', warning: 'saved_propagation_verification_pending',
    })
  })

  it('returns 409 for an optimistic-version conflict without refreshing', async () => {
    changeFeatureControl.mockResolvedValueOnce({ result_code: 'stale', version: 9 })
    const response = await createAdminApp(identity(['finance'])).request(url, {
      method: 'POST', headers, body: JSON.stringify(body),
    }, env)
    expect(response.status).toBe(409)
    expect(refreshFeatureControls).not.toHaveBeenCalled()
  })
})
