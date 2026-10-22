import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultMethodPresentation, type ManualMethodPresentation } from '../src/withdrawals/method-presentation'
import { AdminApiError } from './app/api'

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
const copy = { ar: 'تحويل يدوي', en: 'Manual payout', fr: 'Paiement manuel' }
const manualPresentation: ManualMethodPresentation = { version: 2, name: copy, instructions: copy, fields: [
  { key: 'rip', order: 10, required: true, type: 'text', validation: 'plain_text', label: copy, help: copy },
] }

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

  it.each(['DZD', 'USD'])('enables a valid manual payout with %s currency', async currency => {
    mocks.list.mockResolvedValue({ methods: [{ id: 4, destinationType: 'manual_payout', payoutCurrency: currency,
      customerPresentation: manualPresentation }], audit: [] })
    const response = await action(4, 'enable', reason)
    expect(response.status).toBe(200)
    expect(mocks.enable).toHaveBeenCalledWith(4, true, expect.anything(), env, 'manual_payout')
  })

  it('keeps the fixed mobile processor enable path intact', async () => {
    mocks.list.mockResolvedValue({ methods: [{ id: 3, destinationType: 'mobile_topup', payoutCurrency: 'DZD',
      customerPresentation: defaultMethodPresentation('mobile_topup', 'Mobile Top-up', 'Enter phone details') }], audit: [] })
    expect((await action(3, 'enable', reason)).status).toBe(200)
    expect(mocks.enable).toHaveBeenCalledWith(3, true, expect.anything(), env, 'mobile_topup')
  })

  it('returns an actionable error for a manual payout without customer fields', async () => {
    mocks.list.mockResolvedValue({ methods: [{ id: 4, destinationType: 'manual_payout', payoutCurrency: 'DZD',
      customerPresentation: { ...manualPresentation, fields: [] } }], audit: [] })
    const response = await action(4, 'enable', reason)
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: 'INVALID_METHOD_PRESENTATION', detail: expect.stringContaining('at least one') })
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(new AdminApiError(422, 'INVALID_METHOD_PRESENTATION', undefined,
      'Configure AR/EN/FR copy and at least one valid customer destination field before enabling.').message)
      .toContain('at least one valid customer destination field')
  })

  it('rejects malformed manual field definitions before the database action', async () => {
    mocks.list.mockResolvedValue({ methods: [{ id: 4, destinationType: 'manual_payout', payoutCurrency: 'DZD',
      customerPresentation: { ...manualPresentation, fields: [{ ...manualPresentation.fields[0], key: 'metadata' }] } }], audit: [] })
    const response = await action(4, 'enable', reason)
    expect(response.status).toBe(422)
    expect((await response.json()).error).toBe('INVALID_METHOD_PRESENTATION')
    expect(mocks.enable).not.toHaveBeenCalled()
  })

  it('rejects unsupported manual currency and the legacy processor', async () => {
    mocks.list.mockResolvedValue({ methods: [
      { id: 4, destinationType: 'manual_payout', payoutCurrency: 'EUR', customerPresentation: manualPresentation },
      { id: 5, destinationType: 'account_identifier', payoutCurrency: 'DZD', customerPresentation: null },
    ], audit: [] })
    expect((await action(4, 'enable', reason)).status).toBe(422)
    expect((await action(5, 'enable', reason)).status).toBe(409)
    expect(mocks.enable).not.toHaveBeenCalled()
  })
})
