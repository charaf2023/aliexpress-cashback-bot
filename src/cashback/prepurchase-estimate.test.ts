import { describe, expect, it } from 'vitest'
import { estimatedPrepurchaseCashbackUsd } from './prepurchase-estimate'

describe('display-only pre-purchase cashback projection', () => {
  const base = { indicativePriceUsd: '20.00', ordinaryCommissionRateBps: 1000, customerShareBps: 7000 }
  it('uses exact bounded USD arithmetic and rounds down to cents', () => {
    expect(estimatedPrepurchaseCashbackUsd(base)).toBe('1.40')
    expect(estimatedPrepurchaseCashbackUsd({ ...base, indicativePriceUsd: '19.99' })).toBe('1.39')
  })
  it.each([
    { indicativePriceUsd: null }, { ordinaryCommissionRateBps: null },
    { indicativePriceUsd: '€20' }, { indicativePriceUsd: '0' },
    { ordinaryCommissionRateBps: 20_000 }, { customerShareBps: 0 },
  ])('fails closed on incomplete or invalid inputs: %j', (change) => {
    expect(estimatedPrepurchaseCashbackUsd({ ...base, ...change })).toBeNull()
  })
})
