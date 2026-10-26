import { describe, expect, it } from 'vitest'
import { parseCustomerAccess } from './customer-access'

describe('customer account access action validation', () => {
  it('requires independent confirmation for block, unblock, and deletion', () => {
    expect(parseCustomerAccess('block', { reason: 'Abuse investigation', confirmation: 'BLOCK', acknowledged: true }))
      .toEqual({ reason: 'Abuse investigation', confirmation: 'BLOCK', acknowledged: true })
    expect(parseCustomerAccess('unblock', { reason: 'Appeal accepted', confirmation: 'UNBLOCK' }))
      .toEqual({ reason: 'Appeal accepted', confirmation: 'UNBLOCK' })
    expect(parseCustomerAccess('delete', { reason: 'Customer request', confirmation: 'DELETE', acknowledged: true }))
      .toEqual({ reason: 'Customer request', confirmation: 'DELETE', acknowledged: true })
    expect(parseCustomerAccess('block', { reason: 'Abuse investigation', confirmation: 'DELETE', acknowledged: true })).toBeNull()
    expect(parseCustomerAccess('unblock', { reason: 'Appeal accepted', confirmation: 'UNBLOCK', acknowledged: true })).toBeNull()
    expect(parseCustomerAccess('delete', { reason: 'Customer request', confirmation: 'DELETE', acknowledged: false })).toBeNull()
  })
})
