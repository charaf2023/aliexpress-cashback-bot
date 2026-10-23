import { describe, expect, it } from 'vitest'
import { canSubmitCustomerClosure } from './CustomerClosureAction'

describe('Owner customer-closure confirmation', () => {
  it('keeps the destructive button disabled until reason, exact DELETE, and acknowledgement are present', () => {
    expect(canSubmitCustomerClosure('Customer requested deletion', 'DELETE', true)).toBe(true)
    expect(canSubmitCustomerClosure('   ', 'DELETE', true)).toBe(false)
    expect(canSubmitCustomerClosure('Customer requested deletion', 'delete', true)).toBe(false)
    expect(canSubmitCustomerClosure('Customer requested deletion', 'DELETE', false)).toBe(false)
  })
})
