import { describe, expect, it } from 'vitest'
import { describeWithdrawalProcessingEligibility, type WithdrawalProcessingFacts } from './withdrawal-read-model'
import { parseStartProcessingBody } from './withdrawal-processing'

const valid: WithdrawalProcessingFacts = {
  status: 'requested', itemCount: 2, ownerMismatchCount: 0, otherActiveMappingCount: 0, reservedItemCount: 2,
  mappedSnapshotTotalMatches: true, itemAmountsValid: true, payoutExists: false,
  supportedMethod: true, destinationComplete: true,
}
describe('withdrawal processing presentation and minimal validation', () => {
  it('describes a consistent requested reservation as informationally eligible', () => {
    expect(describeWithdrawalProcessingEligibility(valid)).toEqual({ eligible: true, reasonCode: 'eligible', warnings: [] })
  })
  it.each(['processing', 'paid', 'rejected', 'failed', 'cancelled', 'unknown'])('denies %s', status => {
    expect(describeWithdrawalProcessingEligibility({ ...valid, status }).eligible).toBe(false)
  })
  it.each([
    { itemCount: 0, reservedItemCount: 0 }, { ownerMismatchCount: 1 }, { reservedItemCount: 1 },
    { mappedSnapshotTotalMatches: false }, { itemAmountsValid: false }, { payoutExists: true },
    { supportedMethod: false }, { destinationComplete: false }, { otherActiveMappingCount: 1 },
  ])('explains invariant failure %j', changes => {
    const result = describeWithdrawalProcessingEligibility({ ...valid, ...changes })
    expect(result.eligible).toBe(false)
    expect(result.warnings.length).toBeGreaterThan(0)
  })
  it('accepts only a bounded plain-text reason and strong request key', () => {
    expect(parseStartProcessingBody({ idempotencyKey: 'test-request-12345678', reason: '  Begin manual handling  ' })).toEqual({ idempotencyKey: 'test-request-12345678', reason: 'Begin manual handling' })
  })
  it.each([
    null, [], {}, { idempotencyKey: 'short', reason: 'Reason' },
    { idempotencyKey: 'test-request-12345678', reason: '' },
    { idempotencyKey: 'test-request-12345678', reason: 'xx' },
    { idempotencyKey: 'test-request-12345678', reason: 'x'.repeat(501) },
    { idempotencyKey: 'test-request-12345678', reason: 'bad\u0000reason' },
    ...['actor', 'destination', 'amount', 'status', 'cashbackItemIds', 'payout'].map(key => ({ idempotencyKey: 'test-request-12345678', reason: 'Reason', [key]: 'override' })),
  ])('rejects malformed/overriding request %j', body => expect(parseStartProcessingBody(body)).toBeNull())
})
