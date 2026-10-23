import { describe, expect, it } from 'vitest'
import { parseCustomerClosure } from './customer-closure'

describe('customer closure request validation', () => {
  const valid = { reason: 'Customer requested account deletion', confirmation: 'DELETE', acknowledged: true }

  it('requires a bounded, trimmed reason, exact typed confirmation, and acknowledgement', () => {
    expect(parseCustomerClosure({ ...valid, reason: '  Customer requested account deletion  ' }))
      .toEqual(valid)
    for (const input of [
      { ...valid, reason: '' }, { ...valid, reason: '   ' },
      { ...valid, reason: 'x'.repeat(501) }, { ...valid, reason: 'line\nbreak' },
      { ...valid, confirmation: 'delete' }, { ...valid, acknowledged: false },
      { ...valid, extra: 'injected' }, null,
    ]) expect(parseCustomerClosure(input)).toBeNull()
  })
})
