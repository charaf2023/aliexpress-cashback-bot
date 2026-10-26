import { describe, expect, it } from 'vitest'
import { canSubmitCustomerAccess } from './CustomerAccountActions'

describe('customer access confirmation', () => {
  it('keeps block, unblock, and delete controls separate', () => {
    expect(canSubmitCustomerAccess('block', 'Owner reason', 'BLOCK', true)).toBe(true)
    expect(canSubmitCustomerAccess('unblock', 'Appeal accepted', 'UNBLOCK', false)).toBe(true)
    expect(canSubmitCustomerAccess('delete', 'Customer request', 'DELETE', true)).toBe(true)
    expect(canSubmitCustomerAccess('block', 'Owner reason', 'DELETE', true)).toBe(false)
    expect(canSubmitCustomerAccess('delete', 'Customer request', 'DELETE', false)).toBe(false)
  })
})
