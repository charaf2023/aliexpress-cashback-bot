import { describe, expect, it } from 'vitest'
import { describeWithdrawalRejectionEligibility, type WithdrawalRejectionFacts } from './withdrawal-read-model'
import { parseRejectWithdrawalBody } from './withdrawal-rejection'

const valid: WithdrawalRejectionFacts = {
  status: 'requested', itemCount: 2, ownerMismatchCount: 0, otherActiveMappingCount: 0,
  reservedItemCount: 2, mappedSnapshotTotalMatches: true, itemAmountsValid: true, payoutExists: false,
}

describe('withdrawal rejection presentation and minimal validation', () => {
  it('describes a consistent requested reservation as informationally eligible', () => {
    expect(describeWithdrawalRejectionEligibility(valid)).toEqual({ eligible: true, reasonCode: 'eligible', warnings: [] })
  })
  it.each(['processing', 'paid', 'rejected', 'failed', 'cancelled', 'unknown'])('denies %s', status => {
    expect(describeWithdrawalRejectionEligibility({ ...valid, status }).eligible).toBe(false)
  })
  it.each([
    { itemCount: 0, reservedItemCount: 0 }, { ownerMismatchCount: 1 }, { reservedItemCount: 1 },
    { mappedSnapshotTotalMatches: false }, { itemAmountsValid: false }, { payoutExists: true },
    { otherActiveMappingCount: 1 },
  ])('explains invariant failure %j', changes => {
    const result = describeWithdrawalRejectionEligibility({ ...valid, ...changes })
    expect(result.eligible).toBe(false)
    expect(result.warnings.length).toBeGreaterThan(0)
  })
  it('accepts only a bounded reason and strong request key', () => {
    expect(parseRejectWithdrawalBody({ idempotencyKey: 'reject-request-123456', reason: '  Customer request reviewed  ' }))
      .toEqual({ idempotencyKey: 'reject-request-123456', reason: 'Customer request reviewed' })
  })
  it.each([
    null, [], {}, { idempotencyKey: 'short', reason: 'Reason' },
    { idempotencyKey: 'reject-request-123456', reason: '' },
    { idempotencyKey: 'reject-request-123456', reason: 'xx' },
    { idempotencyKey: 'reject-request-123456', reason: 'x'.repeat(501) },
    { idempotencyKey: 'reject-request-123456', reason: 'bad\u0000reason' },
    ...['actor', 'destination', 'amount', 'status', 'cashbackItemIds', 'payout', 'customerId'].map(key => ({ idempotencyKey: 'reject-request-123456', reason: 'Reason', [key]: 'override' })),
  ])('rejects malformed or overriding request %j', body => expect(parseRejectWithdrawalBody(body)).toBeNull())
})
