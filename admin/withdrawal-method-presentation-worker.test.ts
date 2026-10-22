import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultMethodPresentation } from '../src/withdrawals/method-presentation'

const mocks = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), enable: vi.fn() }))
vi.mock('./server/read-service', async original => ({
  ...await original<typeof import('./server/read-service')>(), listWithdrawalPaymentMethods: mocks.list,
}))
vi.mock('./server/payment-method-actions', async original => ({
  ...await original<typeof import('./server/payment-method-actions')>(),
  configureWithdrawalMethodPresentation: mocks.save,
  setWithdrawalMethodEnabled: mocks.enable,
}))
import { createAdminApp } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'read-only-unused', ADMIN_ACTIONS_DATABASE_URL: 'actions-unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
}
const headers = {
  'Cf-Access-Jwt-Assertion': 'test-token', 'Content-Type': 'application/json',
  Origin: 'https://admin.test', Cookie: 'CF_Authorization=aaa.bbb.ccc; admin_csrf=test-csrf',
  'X-CSRF-Token': 'test-csrf',
}
const identity = (groups: string[]) => async () => ({ email: 'finance@example.test', subject: 'subject', groups, issuedAt: null })
const action = (methodId: number, suffix: string, body: unknown, groups = ['finance']) =>
  createAdminApp(identity(groups)).request(`https://admin.test/api/admin/actions/withdrawal-methods/${methodId}/${suffix}`,
    { method: 'POST', headers, body: JSON.stringify(body) }, env)
const reason = { idempotencyKey: 'method-action-00000001', reason: 'Approved form configuration' }

beforeEach(() => {
  mocks.list.mockReset().mockResolvedValue({ methods: [
    { id: 1, destinationType: 'usdt_wallet', customerPresentation: defaultMethodPresentation('usdt_wallet', 'USDT', 'Wallet') },
    { id: 2, destinationType: 'account_identifier', customerPresentation: null },
    { id: 3, destinationType: 'mobile_topup', customerPresentation: null },
  ], audit: [] })
  mocks.save.mockReset().mockResolvedValue({ result_code: 'updated', method_id: 1 })
  mocks.enable.mockReset().mockResolvedValue({ result_code: 'enabled', method_id: 1, enabled: true })
})

describe('Admin withdrawal presentation and enable boundary', () => {
  it('allows a valid processor-owned localized form and enabled supported method', async () => {
    const presentation = defaultMethodPresentation('usdt_wallet', 'USDT', 'Wallet')
    presentation.fields[0]!.label.ar = 'شبكة جديدة'
    presentation.fields[0]!.order = 20
    presentation.fields[1]!.order = 10
    expect((await action(1, 'presentation', { ...reason, presentation })).status).toBe(200)
    expect(mocks.save).toHaveBeenCalledOnce()
    expect(mocks.save.mock.calls[0]?.[1]).toEqual(presentation)
    expect((await action(1, 'enable', reason)).status).toBe(200)
    expect(mocks.enable).toHaveBeenCalledOnce()
  })

  it('rejects missing required fields and an unsupported draft before touching actions', async () => {
    const presentation = defaultMethodPresentation('usdt_wallet', 'USDT', 'Wallet')
    expect((await action(1, 'presentation', { ...reason, presentation: { ...presentation, fields: [] } })).status).toBe(422)
    expect((await action(2, 'enable', reason)).status).toBe(409)
    expect((await action(3, 'enable', reason)).status).toBe(422)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.enable).not.toHaveBeenCalled()
  })

  it('retains capability and origin checks', async () => {
    expect((await action(1, 'enable', reason, ['read_only'])).status).toBe(403)
    const response = await createAdminApp(identity(['finance'])).request('https://admin.test/api/admin/actions/withdrawal-methods/1/enable',
      { method: 'POST', headers: { ...headers, Origin: 'https://evil.test' }, body: JSON.stringify(reason) }, env)
    expect(response.status).toBe(403)
  })
})
