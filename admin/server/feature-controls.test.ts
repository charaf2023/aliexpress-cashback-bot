import { describe, expect, it } from 'vitest'
import { parseFeatureControlChange } from './feature-controls'
import { actorFromAccessIdentity, hasCapability } from './action-security'

describe('Admin System Controls boundary', () => {
  it('accepts only a confirmed, versioned, reasoned typed transition', () => {
    expect(parseFeatureControlChange({
      featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7,
      idempotencyKey: 'feature-change-key-0001', reason: 'Provider incident containment', confirmed: true,
    })).toEqual(expect.objectContaining({ featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7 }))
    expect(parseFeatureControlChange({
      featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7,
      idempotencyKey: 'feature-change-key-0001', reason: 'Provider incident containment', confirmed: false,
    })).toBeNull()
  })

  it('rejects unknown controls and authority smuggling', () => {
    expect(parseFeatureControlChange({
      featureId: 'GOOGLE_SIGN_IN', enabled: false, expectedVersion: 1,
      idempotencyKey: 'feature-change-key-0002', reason: 'Not a D1 control', confirmed: true,
    })).toBeNull()
    expect(parseFeatureControlChange({
      featureId: 'SHOP_LINK_GENERATION', enabled: false, expectedVersion: 1,
      idempotencyKey: 'feature-change-key-0003', reason: 'Contain provider load', confirmed: true,
      actorRole: 'finance',
    })).toBeNull()
  })

  it('grants the dedicated capability only to operations and finance', () => {
    const actor = (role:string) => actorFromAccessIdentity({ subject: 'subject', email: null, groups: [role], issuedAt: null })
    expect(hasCapability(actor('operations'), 'system_controls_manage')).toBe(true)
    expect(hasCapability(actor('finance'), 'system_controls_manage')).toBe(true)
    expect(hasCapability(actor('support'), 'system_controls_manage')).toBe(false)
    expect(hasCapability(actor('read_only'), 'system_controls_manage')).toBe(false)
  })
})
