import { describe, expect, it } from 'vitest'
import { parseFeatureControlChange } from './feature-controls'
import { actorFromAccessIdentity, hasCapability } from './action-security'

describe('Admin System Controls boundary', () => {
  it('accepts only a confirmed, versioned, reasoned typed transition', () => {
    expect(parseFeatureControlChange({
      featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7,
      idempotencyKey: 'feature-change-key-0001', reason: 'Provider incident containment', confirmed: true,
      disableDuration: '1h',
    })).toEqual(expect.objectContaining({ featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7 }))
    expect(parseFeatureControlChange({
      featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, expectedVersion: 7,
      idempotencyKey: 'feature-change-key-0001', reason: 'Provider incident containment', confirmed: false,
      disableDuration: 'manual',
    })).toBeNull()
  })

  it('rejects unknown controls and authority smuggling', () => {
    expect(parseFeatureControlChange({
      featureId: 'NOT_A_CONTROL', enabled: false, expectedVersion: 1,
      idempotencyKey: 'feature-change-key-0002', reason: 'Not a known control', confirmed: true,
      disableDuration: 'manual',
    })).toBeNull()
    expect(parseFeatureControlChange({
      featureId: 'SHOP_LINK_GENERATION', enabled: false, expectedVersion: 1,
      idempotencyKey: 'feature-change-key-0003', reason: 'Contain provider load', confirmed: true,
      disableDuration: 'manual',
      actorRole: 'finance',
    })).toBeNull()
  })

  it.each(['15m', '1h', '6h', 'manual'])('accepts the approved %s disable duration', (disableDuration) => {
    expect(parseFeatureControlChange({
      featureId: 'GOOGLE_SIGN_IN', enabled: false, expectedVersion: 1,
      idempotencyKey: `feature-change-${disableDuration}-key`, reason: 'Temporary auth incident', confirmed: true,
      disableDuration,
    })).toEqual(expect.objectContaining({ disableDuration }))
  })

  it('grants the dedicated capability to Owner, Operations, and Finance only', () => {
    const actor = (role:string) => actorFromAccessIdentity({ subject: 'subject', email: null, groups: [role], issuedAt: null })
    expect(hasCapability(actor('operations'), 'system_controls_manage')).toBe(true)
    expect(hasCapability(actor('finance'), 'system_controls_manage')).toBe(true)
    expect(hasCapability(actor('owner'), 'system_controls_manage')).toBe(true)
    expect(hasCapability(actor('support'), 'system_controls_manage')).toBe(false)
    expect(hasCapability(actor('read_only'), 'system_controls_manage')).toBe(false)
  })
})
