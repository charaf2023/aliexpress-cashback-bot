import { describe, expect, it } from 'vitest'
import { parseCustomerShareAction, parseMinimumWithdrawalAction } from './business-settings-actions'

const common = {
  expectedVersionId: 7,
  idempotencyKey: 'business-setting-key-00001',
  reason: 'Approved future business rule adjustment',
  confirmFutureOnly: true,
}

describe('typed business-setting action inputs', () => {
  it('accepts only positive exact-decimal USD minimums', () => {
    expect(parseMinimumWithdrawalAction({ ...common, value: '10.250001' })?.value).toBe('10.250001')
    for (const value of ['0', '-1', '1e2', 'NaN', '1.1234567', '01.00', '1000000000000']) {
      expect(parseMinimumWithdrawalAction({ ...common, value })).toBeNull()
    }
  })

  it('accepts positive integer customer share through 10000 basis points', () => {
    expect(parseCustomerShareAction({ ...common, value: 1 })?.value).toBe(1)
    expect(parseCustomerShareAction({ ...common, value: 10000 })?.value).toBe(10000)
    expect(parseCustomerShareAction({ ...common, value: 0 })).toBeNull()
    expect(parseCustomerShareAction({ ...common, value: 10001 })).toBeNull()
    expect(parseCustomerShareAction({ ...common, value: 12.5 })).toBeNull()
  })

  it('requires compare-and-set, reason, idempotency, and explicit future-only confirmation', () => {
    expect(parseCustomerShareAction({ ...common, value: 3000, confirmFutureOnly: false })).toBeNull()
    expect(parseCustomerShareAction({ ...common, value: 3000, expectedVersionId: 0 })).toBeNull()
    expect(parseCustomerShareAction({ ...common, value: 3000, idempotencyKey: '' })).toBeNull()
    expect(parseCustomerShareAction({ ...common, value: 3000, unexpected: '10' })).toBeNull()
  })
})
