import { describe, expect, it } from 'vitest'
import { parseMarkManualAllocationPaidBody } from './allocation-paid-manual'

const common = {
  idempotencyKey: 'manual-paid-key-000001', reason: 'External manual payment confirmed',
  allocatedUsdConfirmation: '8.00', externalReference: 'SAFE-MANUAL-REFERENCE-001',
  confirmedExternalPayment: true,
}
const usd = { ...common, payoutCurrency: 'USD', actualAmount: '8.00',
  usdToDzdRate: null, rateSource: null, rateQuotedAt: null }
const dzd = { ...common, payoutCurrency: 'DZD', actualAmount: '2120.00',
  usdToDzdRate: '265', rateSource: 'Synthetic operator quote',
  rateQuotedAt: '2026-09-23T10:00:00Z' }

describe('manual payout evidence request validation', () => {
  it('accepts USD without FX and DZD with the same quote fields as Mobile Top-up', () => {
    expect(parseMarkManualAllocationPaidBody(usd)).toMatchObject(usd)
    expect(parseMarkManualAllocationPaidBody(dzd)).toMatchObject({ ...dzd, rateQuotedAt: '2026-09-23T10:00:00.000Z' })
  })

  it.each([
    { ...usd, payoutCurrency: 'EUR' },
    { ...usd, usdToDzdRate: '265' },
    { ...usd, confirmedExternalPayment: false },
    { ...usd, actualAmount: '0' },
    { ...usd, actor: 'fake-browser-actor' },
    { ...dzd, usdToDzdRate: null },
    { ...dzd, usdToDzdRate: '0' },
    { ...dzd, actualAmount: '2120.001' },
    { ...dzd, rateSource: 'x' },
    { ...dzd, rateQuotedAt: '2026-09-23 10:00:00' },
    { ...dzd, externalReference: '<script>' },
  ])('rejects unsupported or incomplete financial evidence %#', value => {
    expect(parseMarkManualAllocationPaidBody(value)).toBeNull()
  })
})
