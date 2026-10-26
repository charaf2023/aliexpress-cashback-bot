import { describe, expect, it } from 'vitest'
import {
  actorFromAccessIdentity,
  buildSafeAuditRecord,
  hasCapability,
  validateActionHttpRequest,
  validateActionRequest,
  validateExactDecimal,
  validateIdempotencyKey,
  isSoleLegacyOwnerBootstrapSubject,
  ADMIN_CAPABILITIES,
  requiredRoles,
} from './action-security'

describe('admin action security foundation', () => {
  it('derives actor only from validated Access identity and fails closed for missing groups', () => {
    const actor = actorFromAccessIdentity({ subject: 'sub', email: 'admin@example.com', groups: [], issuedAt: null })
    expect(actor.roles).toEqual([])
    expect(hasCapability(actor, 'withdrawal_pay')).toBe(false)
  })
  it('maps capabilities to explicit roles', () => {
    const actor = actorFromAccessIdentity({ subject: 'sub', email: null, groups: ['finance'], issuedAt: null })
    expect(hasCapability(actor, 'withdrawal_pay')).toBe(true)
    expect(hasCapability(actor, 'order_resync')).toBe(true)
    expect(hasCapability(actor, 'financial_reconciliation_view')).toBe(true)
    expect(hasCapability(actor, 'financial_reconciliation_review')).toBe(true)
    const operations = actorFromAccessIdentity({ subject: 'sub', email: null, groups: ['operations'], issuedAt: null })
    expect(hasCapability(operations, 'order_resync')).toBe(false)
    expect(hasCapability(operations, 'financial_reconciliation_view')).toBe(false)
    expect(hasCapability(operations, 'financial_reconciliation_review')).toBe(false)
    expect(hasCapability(operations, 'business_analytics_view')).toBe(false)
    expect(hasCapability(operations, 'expense_manage')).toBe(false)
  })
  it('gives Owner every capability while keeping Team & Roles Owner-only', () => {
    const owner = actorFromAccessIdentity({ subject: 'owner-subject', email: 'owner@example.test', groups: ['owner'], issuedAt: null })
    for (const capability of ADMIN_CAPABILITIES) expect(hasCapability(owner, capability)).toBe(true)
    for (const role of ['finance', 'operations', 'support', 'read_only'] as const) {
      const actor = actorFromAccessIdentity({ subject: `${role}-subject`, email: null, groups: [role], issuedAt: null })
      expect(hasCapability(actor, 'team_roles_manage')).toBe(false)
      expect(hasCapability(actor, 'customer_delete')).toBe(false)
      expect(hasCapability(actor, 'order_delete')).toBe(false)
    }
  })
  it('preserves the reviewed non-Owner separation-of-duties matrix', () => {
    const expected = {
      finance: ['order_resync','provider_sync','system_controls_manage','customer_pii_view','financial_reconciliation_view','financial_reconciliation_review','exceptions_financial_view','withdrawal_process','withdrawal_reject','withdrawal_fail','withdrawal_pay','withdrawal_destination_reveal','withdrawal_method_manage','business_settings_manage','business_analytics_view','expense_manage','funding_create','funding_cancel','funding_confirm'],
      operations: ['provider_sync','system_controls_manage','support_manage','customer_pii_view','exceptions_operations_view','exceptions_support_view','withdrawal_process','notification_retry','notification_acknowledge','notification_suppress'],
      support: ['support_manage','customer_pii_view','exceptions_support_view','notification_retry','notification_acknowledge'],
      read_only: [],
    } as const
    for (const [role, capabilities] of Object.entries(expected)) {
      const actual = ADMIN_CAPABILITIES.filter((capability) => requiredRoles(capability).includes(role as never))
      expect(actual).toEqual(capabilities)
    }
  })
  it('permits legacy Owner bootstrap only for one exact trusted Finance subject', () => {
    const identity = { subject: 'trusted-subject', email: 'owner@example.test', groups: ['finance'], issuedAt: null }
    expect(isSoleLegacyOwnerBootstrapSubject(identity, { ADMIN_FINANCE_SUBJECTS: 'trusted-subject' })).toBe(true)
    expect(isSoleLegacyOwnerBootstrapSubject(identity, { ADMIN_FINANCE_SUBJECTS: 'trusted-subject,other-subject' })).toBe(false)
    expect(isSoleLegacyOwnerBootstrapSubject(identity, { ADMIN_FINANCE_SUBJECTS: 'other-subject' })).toBe(false)
    expect(isSoleLegacyOwnerBootstrapSubject(identity, { ADMIN_FINANCE_SUBJECTS: 'invalid subject' })).toBe(false)
  })
  it('matches configured role names without case sensitivity but does not infer from email', () => {
    const finance = actorFromAccessIdentity({ subject: 'sub', email: 'staff@example.test', groups: [' Finance '], issuedAt: null })
    expect(finance.roles).toEqual(['finance'])
    expect(hasCapability(finance, 'business_settings_manage')).toBe(true)
    expect(hasCapability(finance, 'business_analytics_view')).toBe(true)
    expect(hasCapability(finance, 'expense_manage')).toBe(true)
    const unknown = actorFromAccessIdentity({ subject: 'sub', email: 'finance@example.test', groups: ['employees'], issuedAt: null })
    expect(unknown.roles).toEqual([])
    expect(hasCapability(unknown, 'business_settings_manage')).toBe(false)
  })
  it.each([
    ['ADMIN_FINANCE_SUBJECTS', 'finance'],
    ['ADMIN_OPERATIONS_SUBJECTS', 'operations'],
    ['ADMIN_SUPPORT_SUBJECTS', 'support'],
    ['ADMIN_READONLY_SUBJECTS', 'read_only'],
  ] as const)('maps a verified subject through %s to %s', (key, role) => {
    const actor = actorFromAccessIdentity(
      { subject: 'verified-subject', email: null, groups: ['generic-account-membership'], issuedAt: null },
      { [key]: 'another-subject,verified-subject' },
    )
    expect(actor.roles).toEqual([role])
  })
  it('keeps unknown subjects restricted', () => {
    const actor = actorFromAccessIdentity(
      { subject: 'unknown-subject', email: null, groups: ['generic-account-membership'], issuedAt: null },
      { ADMIN_FINANCE_SUBJECTS: 'verified-finance-subject' },
    )
    expect(actor.roles).toEqual([])
    expect(hasCapability(actor, 'business_settings_manage')).toBe(false)
  })
  it('preserves group-based Finance resolution', () => {
    const actor = actorFromAccessIdentity(
      { subject: 'unmapped-subject', email: null, groups: [' Finance '], issuedAt: null },
      { ADMIN_FINANCE_SUBJECTS: 'another-subject' },
    )
    expect(actor.roles).toEqual(['finance'])
  })
  it('fails closed for conflicting group or subject mappings', () => {
    const groupConflict = actorFromAccessIdentity(
      { subject: 'verified-subject', email: null, groups: ['support'], issuedAt: null },
      { ADMIN_FINANCE_SUBJECTS: 'verified-subject' },
    )
    const subjectConflict = actorFromAccessIdentity(
      { subject: 'verified-subject', email: null, groups: [], issuedAt: null },
      { ADMIN_FINANCE_SUBJECTS: 'verified-subject', ADMIN_OPERATIONS_SUBJECTS: 'verified-subject' },
    )
    expect(groupConflict.roles).toEqual([])
    expect(subjectConflict.roles).toEqual([])
  })
  it('rejects HTTP requests without origin, JSON, and double-submit CSRF', () => {
    const base = { method: 'POST', headers: { 'content-type': 'application/json' } }
    expect(validateActionHttpRequest(new Request('https://admin.test/api/admin/actions/x', base), 'https://admin.test').ok).toBe(false)
    expect(validateActionHttpRequest(new Request('https://admin.test/api/admin/actions/x', {
      ...base, headers: { ...base.headers, origin: 'https://evil.test' },
    }), 'https://admin.test').ok).toBe(false)
    expect(validateActionHttpRequest(new Request('https://admin.test/api/admin/actions/x', {
      ...base, headers: { ...base.headers, origin: 'https://admin.test' },
    }), 'https://admin.test').ok).toBe(false)
  })
  it('requires a strong idempotency key and validates exact decimals', () => {
    expect(validateIdempotencyKey('short')).toBeNull()
    expect(validateIdempotencyKey('request-1234567890')).toBe('request-1234567890')
    expect(validateExactDecimal('12.340000')).toBe('12.340000')
    expect(validateExactDecimal('12.3456789')).toBeNull()
    expect(validateExactDecimal(12.3)).toBeNull()
  })
  it('validates action bodies and sanitizes audit context', () => {
    expect(validateActionRequest({ idempotencyKey: 'request-1234567890', amount: '2.50' }).ok).toBe(true)
    expect(validateActionRequest({ idempotencyKey: 'bad' }).ok).toBe(false)
    const record = buildSafeAuditRecord({
      actor: { subject: 's', email: 'a@example.com', roles: ['finance'], authenticatedAt: null },
      actionType: 'withdrawal_pay',
      targetType: 'withdrawal',
      requestId: 'r',
      outcome: 'completed',
      reason: 'safe',
      beforeState: 'processing',
      afterState: 'paid',
    })
    expect(record).not.toHaveProperty('token')
    expect(record).not.toHaveProperty('walletAddress')
    expect(record.actorRole).toBe('finance')
  })
})

