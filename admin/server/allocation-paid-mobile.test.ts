import { describe, expect, it } from 'vitest'
import { parseMarkMobileAllocationPaidBody } from './allocation-paid-mobile'

const valid = {
  idempotencyKey: 'mobile-paid-key-000001',
  reason: 'External mobile top-up confirmed',
  allocatedUsdConfirmation: '8.00',
  usdToDzdRate: '265',
  rateSource: 'Synthetic operator quote',
  rateQuotedAt: '2026-09-23T10:00:00Z',
  actualDzdAmount: '2120.00',
  externalReference: 'SAFE-REFERENCE-001',
  confirmedExternalTopup: true,
}

describe('mobile allocation paid request validation', () => {
  it('accepts exact decimals, a timezone-bearing quote time, and an optional reference', () => {
    expect(parseMarkMobileAllocationPaidBody(valid)).toMatchObject({
      allocatedUsdConfirmation: '8.00', usdToDzdRate: '265',
      actualDzdAmount: '2120.00', externalReference: 'SAFE-REFERENCE-001',
      confirmedExternalTopup: true,
    })
    expect(parseMarkMobileAllocationPaidBody({ ...valid, externalReference: '   ' }))
      .toMatchObject({ externalReference: null })
    expect(parseMarkMobileAllocationPaidBody({ ...valid, externalReference: undefined }))
      .toMatchObject({ externalReference: null })
  })

  it.each([
    { usdToDzdRate: '2.65e2' },
    { usdToDzdRate: '0' },
    { usdToDzdRate: '-265' },
    { usdToDzdRate: '265.1234567890123' },
    { actualDzdAmount: '2120.001' },
    { actualDzdAmount: '0' },
    { rateQuotedAt: '2026-09-23 10:00:00' },
    { rateSource: 'x' },
    { externalReference: '<script>' },
    { confirmedExternalTopup: false },
    { actor: 'fake-browser-actor' },
  ])('rejects malformed or untrusted input %j', (change) => {
    expect(parseMarkMobileAllocationPaidBody({ ...valid, ...change })).toBeNull()
  })
})
