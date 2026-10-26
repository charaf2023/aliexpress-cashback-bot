import { describe, expect, it } from 'vitest'
import { parseOrderDelete } from './order-delete'

describe('Owner order deletion request', () => {
  it('requires a bounded reason, typed DELETE, and explicit acknowledgement', () => {
    expect(parseOrderDelete({ reason: '  Mistaken test order  ', confirmation: 'DELETE', acknowledged: true }))
      .toEqual({ reason: 'Mistaken test order', confirmation: 'DELETE', acknowledged: true })
    for (const value of [
      { reason: '', confirmation: 'DELETE', acknowledged: true }, { reason: '   ', confirmation: 'DELETE', acknowledged: true },
      { reason: 'x'.repeat(501), confirmation: 'DELETE', acknowledged: true },
      { reason: 'line\nbreak', confirmation: 'DELETE', acknowledged: true },
      { reason: 'Mistaken test order', confirmation: 'delete', acknowledged: true },
      { reason: 'Mistaken test order', confirmation: 'DELETE', acknowledged: false },
      { reason: 'Mistaken test order', confirmation: 'DELETE' },
      { reason: 'Mistaken test order', confirmation: 'DELETE', acknowledged: true, extra: true }, null,
    ]) expect(parseOrderDelete(value)).toBeNull()
  })
})
