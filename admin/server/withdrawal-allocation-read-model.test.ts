import { describe, expect, it } from 'vitest'
import {
  CONFIRMED_UNPAID_FAILURE_CATEGORIES,
  describeAllocationConsistency,
  describeAllocationReconciliation,
  describeWithdrawalAllocationConsistency,
  isConfirmedUnpaidFailureCategory,
  type SafeWithdrawalAllocation,
} from './withdrawal-allocation-read-model'

function allocation(
  changes: Partial<SafeWithdrawalAllocation> = {},
): SafeWithdrawalAllocation {
  return {
    id: 1,
    withdrawalRequestId: 10,
    methodCode: 'usdt_wallet',
    methodDisplayName: 'USDT',
    payoutCurrency: 'USDT',
    destinationType: 'usdt_wallet',
    destinationLabel: 'Wallet',
    destination: 'TQ8••••••••7Ks',
    destinationContextLabel: 'Network',
    destinationContext: 'TRC20',
    amountUsd: '2.27',
    state: 'processing',
    createdAt: '2026-09-18T10:00:00.000Z',
    updatedAt: '2026-09-18T10:01:00.000Z',
    processingAt: '2026-09-18T10:01:00.000Z',
    paidAt: null,
    failedAt: null,
    cancelledAt: null,
    payoutEvidence: null,
    failureRecord: null,
    amountValid: true,
    methodSnapshotValid: true,
    destinationSnapshotValid: true,
    ...changes,
  }
}

function consistency(allocations: SafeWithdrawalAllocation[], requestedAmountUsd = '10.27') {
  return describeWithdrawalAllocationConsistency({
    withdrawalId: 10,
    allocationModel: 'split',
    withdrawalStatus: 'processing',
    requestedAmountUsd,
    mappedSnapshotTotalUsd: requestedAmountUsd,
    mappedCurrentTotalUsd: requestedAmountUsd,
    reservedCashbackUsd: requestedAmountUsd,
    mappedItemCount: 2,
    reservedItemCount: 2,
    parentPayoutExists: false,
    allocations,
  })
}

describe('withdrawal payout allocation readiness model', () => {
  it('accepts only controlled confirmed-unpaid failure categories', () => {
    for (const category of CONFIRMED_UNPAID_FAILURE_CATEGORIES) {
      expect(isConfirmedUnpaidFailureCategory(category)).toBe(true)
    }
    expect(isConfirmedUnpaidFailureCategory('unknown')).toBe(false)
    expect(isConfirmedUnpaidFailureCategory('payment_outcome_uncertain')).toBe(false)
    expect(isConfirmedUnpaidFailureCategory('provider_timeout')).toBe(false)
  })

  it('preserves exact totals across multiple allocations without floating point', () => {
    const result = consistency([
      allocation({ id: 1, amountUsd: '2.27' }),
      allocation({
        id: 2,
        methodCode: 'mobile_topup',
        methodDisplayName: 'Mobile Top-up',
        payoutCurrency: 'DZD',
        destinationType: 'mobile_topup',
        destinationLabel: 'Phone',
        destination: '05••••••21',
        destinationContextLabel: 'Operator',
        destinationContext: 'Djezzy',
        amountUsd: '8.00',
      }),
    ])
    expect(result).toMatchObject({
      valid: true,
      allocatedTotalUsd: '10.27',
      remainingUnallocatedUsd: '0',
      overallocatedUsd: '0',
      reservedCashbackUsd: '10.27',
      stateSummary: 'All payout legs are processing',
    })
  })

  it('reports exact under-allocation and over-allocation as action-blocking warnings', () => {
    const under = consistency([allocation({ amountUsd: '10.26' })])
    expect(under.valid).toBe(false)
    expect(under.remainingUnallocatedUsd).toBe('0.01')
    expect(under.warnings).toContain('Allocation total does not exactly equal the parent withdrawal amount.')

    const over = consistency([allocation({ amountUsd: '10.28' })])
    expect(over.valid).toBe(false)
    expect(over.overallocatedUsd).toBe('0.01')
  })

  it('preserves disabled historical method snapshots without consulting current catalog state', () => {
    const historical = allocation({
      methodCode: 'retired_method',
      methodDisplayName: 'Retired historical method',
      payoutCurrency: 'DZD',
      destinationType: 'account_identifier',
      destinationLabel: 'Account identifier',
      destination: '••••3057',
      destinationContextLabel: null,
      destinationContext: null,
    })
    expect(describeAllocationConsistency(historical, 10)).toEqual({ valid: true, warnings: [] })
  })

  it('requires timestamps that correspond to terminal allocation states', () => {
    expect(describeAllocationConsistency(allocation({ state: 'paid', paidAt: null }), 10).warnings)
      .toContain('Paid allocation has no paid timestamp.')
    expect(describeAllocationConsistency(allocation({ state: 'failed', failedAt: null }), 10).warnings)
      .toContain('Failed allocation has no failed timestamp.')
    expect(describeAllocationConsistency(allocation({ state: 'future_state' }), 10).warnings)
      .toContain('Allocation state is unknown.')
  })

  it('presents paid plus processing and paid plus failed as explicit partial outcomes', () => {
    const paid = allocation({
      id: 1, amountUsd: '2.27', state: 'paid', paidAt: '2026-09-18T10:02:00.000Z',
      payoutEvidence: {
        actualPayoutAmount: '2.27', actualPayoutCurrency: 'USDT',
        evidenceType: 'crypto_transaction', maskedExternalReference: 'masked',
        exchangeRate: null, exchangeRateSource: null, exchangeRateQuotedAt: null,
        actorType: 'cloudflare_access', actorEmail: null,
        paidAt: '2026-09-18T10:02:00.000Z',
      },
    })
    const processing = allocation({ id: 2, amountUsd: '8', state: 'processing' })
    expect(consistency([paid, processing]).stateSummary).toBe('Partially paid; payout handling continues')

    const failed = allocation({ id: 2, amountUsd: '8', state: 'failed', failedAt: '2026-09-18T10:03:00.000Z',
      failureRecord: { category: 'provider_rejected', reason: 'Provider confirmed no delivery.', actorEmail: 'finance@example.invalid', requestId: 'request-failed-1', failedAt: '2026-09-18T10:03:00.000Z' } })
    expect(consistency([paid, failed]).stateSummary).toBe('Partial success requires reconciliation')
    expect(consistency([paid, failed])).toMatchObject({
      reconciliationState: 'requires_reconciliation',
      parentFinalizationEligible: false,
      parentFinalizationReason: 'allocations_not_all_paid',
      reservedCashbackUsd: '10.27',
    })
  })

  it('distinguishes all-processing, partial success, and exact all-paid readiness', () => {
    const firstPaid = allocation({
      id: 1, amountUsd: '2.27', state: 'paid', paidAt: '2026-09-18T10:02:00.000Z',
      payoutEvidence: {
        actualPayoutAmount: '2.27', actualPayoutCurrency: 'USDT',
        evidenceType: 'crypto_transaction', maskedExternalReference: 'masked',
        exchangeRate: null, exchangeRateSource: null, exchangeRateQuotedAt: null,
        actorType: 'cloudflare_access', actorEmail: null,
        paidAt: '2026-09-18T10:02:00.000Z',
      },
    })
    const secondProcessing = allocation({ id: 2, amountUsd: '8' })
    expect(consistency([allocation({ id: 1, amountUsd: '2.27' }), secondProcessing])).toMatchObject({
      reconciliationState: 'processing', parentFinalizationEligible: false,
    })
    expect(consistency([firstPaid, secondProcessing])).toMatchObject({
      reconciliationState: 'partial_success', parentFinalizationEligible: false,
    })

    const secondPaid = allocation({
      id: 2, amountUsd: '8', methodCode: 'mobile_topup', methodDisplayName: 'Mobile Top-up',
      payoutCurrency: 'DZD', destinationType: 'mobile_topup', destinationLabel: 'Phone',
      destination: '05\u2022\u2022\u2022\u2022\u2022\u202221', destinationContextLabel: 'Operator', destinationContext: 'Djezzy',
      state: 'paid', paidAt: '2026-09-18T10:03:00.000Z',
      payoutEvidence: {
        actualPayoutAmount: '2120', actualPayoutCurrency: 'DZD', evidenceType: 'mobile_topup',
        maskedExternalReference: null, exchangeRate: '265', exchangeRateSource: 'Finance quote',
        exchangeRateQuotedAt: '2026-09-18T10:00:00.000Z', actorType: 'cloudflare_access',
        actorEmail: null, paidAt: '2026-09-18T10:03:00.000Z',
      },
    })
    expect(consistency([firstPaid, secondPaid])).toMatchObject({
      stateSummary: 'All payout legs recorded as paid',
      reconciliationState: 'all_paid_ready',
      parentFinalizationEligible: true,
      parentFinalizationReason: 'eligible',
      reservedCashbackUsd: '10.27',
    })
  })

  it('keeps uncertain outcomes processing and makes payout evidence failure-ineligible', () => {
    const processing = allocation()
    expect(describeAllocationReconciliation({
      withdrawalStatus: 'processing', allocation: processing,
      parentConsistencyValid: true, allocationConsistencyValid: true,
    })).toMatchObject({
      state: 'processing',
      failurePotentiallyEligible: true,
      failureEligibilityReason: 'potentially_eligible',
    })

    const paidEvidence = {
      actualPayoutAmount: '2.27', actualPayoutCurrency: 'USDT',
      evidenceType: 'crypto_transaction', maskedExternalReference: 'masked',
      exchangeRate: null, exchangeRateSource: null, exchangeRateQuotedAt: null,
      actorType: 'cloudflare_access', actorEmail: null,
      paidAt: '2026-09-18T10:02:00.000Z',
    }
    expect(describeAllocationReconciliation({
      withdrawalStatus: 'processing',
      allocation: allocation({ payoutEvidence: paidEvidence }),
      parentConsistencyValid: false, allocationConsistencyValid: false,
    })).toMatchObject({
      failurePotentiallyEligible: false,
      failureEligibilityReason: 'payout_evidence_present',
    })
    expect(describeAllocationReconciliation({
      withdrawalStatus: 'processing',
      allocation: allocation({ state: 'paid', paidAt: '2026-09-18T10:02:00.000Z' }),
      parentConsistencyValid: false, allocationConsistencyValid: false,
    })).toMatchObject({
      label: 'Inconsistent paid state',
      failurePotentiallyEligible: false,
      failureEligibilityReason: 'inconsistent',
    })
  })

  it('models failed as confirmed unpaid and recovery-required without releasing parent cashback', () => {
    const failed = allocation({ state: 'failed', failedAt: '2026-09-18T10:03:00.000Z',
      failureRecord: { category: 'provider_rejected', reason: 'Provider confirmed no delivery.', actorEmail: 'finance@example.invalid', requestId: 'request-failed-2', failedAt: '2026-09-18T10:03:00.000Z' } })
    expect(describeAllocationReconciliation({
      withdrawalStatus: 'processing', allocation: failed,
      parentConsistencyValid: true, allocationConsistencyValid: true,
    })).toMatchObject({
      state: 'failed_confirmed_unpaid',
      failurePotentiallyEligible: false,
      requiresRecovery: true,
    })
    expect(consistency([failed], '2.27')).toMatchObject({
      reconciliationState: 'requires_reconciliation',
      parentFinalizationEligible: false,
      reservedCashbackUsd: '2.27',
    })
  })

  it('blocks payout readiness when reserved cashback or legacy payout evidence is inconsistent', () => {
    const result = describeWithdrawalAllocationConsistency({
      withdrawalId: 10,
      allocationModel: 'split',
      withdrawalStatus: 'processing',
      requestedAmountUsd: '2.27',
      mappedSnapshotTotalUsd: '2.27',
      mappedCurrentTotalUsd: '2.27',
      reservedCashbackUsd: '0',
      mappedItemCount: 1,
      reservedItemCount: 0,
      parentPayoutExists: true,
      allocations: [allocation()],
    })
    expect(result.valid).toBe(false)
    expect(result.warnings).toContain('Not every mapped cashback item remains reserved for this active withdrawal.')
    expect(result.warnings).toContain('A legacy parent-level payout record exists for this split withdrawal.')
  })
})
