import { describe, expect, it } from 'vitest'
import {
  actorFromAccessIdentity,
  buildSafeAuditRecord,
  hasCapability,
  validateActionHttpRequest,
  validateActionRequest,
  validateExactDecimal,
  validateIdempotencyKey,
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
    expect(hasCapability(actor, 'financial_reconciliation_review')).toBe(true)
    const operations = actorFromAccessIdentity({ subject: 'sub', email: null, groups: ['operations'], issuedAt: null })
    expect(hasCapability(operations, 'order_resync')).toBe(false)
    expect(hasCapability(operations, 'financial_reconciliation_review')).toBe(false)
  })
  it('matches configured role names without case sensitivity but does not infer from email', () => {
    const finance = actorFromAccessIdentity({ subject: 'sub', email: 'staff@example.test', groups: [' Finance '], issuedAt: null })
    expect(finance.roles).toEqual(['finance'])
    expect(hasCapability(finance, 'business_settings_manage')).toBe(true)
    const unknown = actorFromAccessIdentity({ subject: 'sub', email: 'finance@example.test', groups: ['employees'], issuedAt: null })
    expect(unknown.roles).toEqual([])
    expect(hasCapability(unknown, 'business_settings_manage')).toBe(false)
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

