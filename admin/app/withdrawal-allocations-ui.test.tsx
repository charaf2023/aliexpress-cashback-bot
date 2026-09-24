import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  WithdrawalAllocationsPanel,
  type WithdrawalAllocationSummaryView,
  type WithdrawalAllocationView,
} from './WithdrawalAllocationsPanel'

const summary: WithdrawalAllocationSummaryView = {
  model: 'split',
  valid: true,
  actionSafe: true,
  allocationCount: 2,
  allocatedTotalUsd: '10.27',
  remainingUnallocatedUsd: '0',
  overallocatedUsd: '0',
  reservedCashbackUsd: '10.27',
  stateSummary: 'All payout legs are processing',
  reconciliationState: 'processing',
  reconciliationSummary: 'Payout handling is in progress; uncertain outcomes must remain processing',
  parentFinalizationEligible: false,
  parentFinalizationReason: 'allocations_not_all_paid',
  warnings: [],
}

const allocations: WithdrawalAllocationView[] = [
  {
    id: 41,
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
    createdAt: '2026-09-18T09:00:00.000Z',
    processingAt: '2026-09-18T10:00:00.000Z',
    paidAt: null,
    failedAt: null,
    payoutEvidence: null,
    failureRecord: null,
    revealEligible: true,
    revealEligibilityReason: 'eligible',
    markPaidUsdtEligible: true,
    markPaidUsdtEligibilityReason: 'eligible',
    markPaidMobileEligible: false,
    markPaidMobileEligibilityReason: 'wrong_method',
    markFailedEligible: true,
    markFailedEligibilityReason: 'eligible',
    reconciliation: {
      state: 'processing',
      label: 'Processing — outcome must be certain',
      guidance: 'Potential future failure eligibility requires proof that no value was delivered. An uncertain outcome must remain processing.',
      failurePotentiallyEligible: true,
      failureEligibilityReason: 'potentially_eligible',
      requiresRecovery: false,
    },
    consistency: { valid: true, warnings: [] },
  },
  {
    id: 42,
    methodCode: 'mobile_topup',
    methodDisplayName: 'Mobile Top-up',
    payoutCurrency: 'DZD',
    destinationType: 'mobile_topup',
    destinationLabel: 'Phone',
    destination: '05••••••21',
    destinationContextLabel: 'Operator',
    destinationContext: 'Djezzy',
    amountUsd: '8',
    state: 'processing',
    createdAt: '2026-09-18T09:00:00.000Z',
    processingAt: '2026-09-18T10:00:00.000Z',
    paidAt: null,
    failedAt: null,
    payoutEvidence: null,
    failureRecord: null,
    revealEligible: true,
    revealEligibilityReason: 'eligible',
    markPaidUsdtEligible: false,
    markPaidUsdtEligibilityReason: 'wrong_method',
    markPaidMobileEligible: true,
    markPaidMobileEligibilityReason: 'eligible',
    markFailedEligible: true,
    markFailedEligibilityReason: 'eligible',
    reconciliation: {
      state: 'processing',
      label: 'Processing — outcome must be certain',
      guidance: 'Potential future failure eligibility requires proof that no value was delivered. An uncertain outcome must remain processing.',
      failurePotentiallyEligible: true,
      failureEligibilityReason: 'potentially_eligible',
      requiresRecovery: false,
    },
    consistency: { valid: true, warnings: [] },
  },
]

describe('withdrawal allocation readiness UI', () => {
  it('renders exact parent/allocation totals, generic masked destinations, and lifecycle timestamps', () => {
    const html = renderToStaticMarkup(
      <WithdrawalAllocationsPanel parentAmountUsd="10.27" allocations={allocations} summary={summary}
        withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt={false} canMarkPaidMobile={false} onRefresh={() => undefined} />,
    )
    expect(html).toContain('Parent total')
    expect(html).toContain('$10.27')
    expect(html).toContain('Remaining / unallocated')
    expect(html).toContain('$0.00')
    expect(html).toContain('Wallet: TQ8••••••••7Ks')
    expect(html).toContain('Phone: 05••••••21')
    expect(html).toContain('Network: TRC20')
    expect(html).toContain('Operator: Djezzy')
    expect(html).toContain('Not recorded')
    expect(html).toContain('Failure means confirmed no value delivered.')
    expect(html).toContain('uncertain, keep the allocation Processing')
    expect(html).toContain('Eligible only after confirmed-unpaid finance attestation')
    expect(html).not.toMatch(/walletAddress|phoneNumber|destination_data|DATABASE_URL/)
  })

  it('renders a strong warning and blocks future payout presentation for inconsistent totals', () => {
    const html = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27"
      allocations={[{ ...allocations[0], amountUsd: '10' }]}
      summary={{
        ...summary,
        valid: false,
        actionSafe: false,
        allocationCount: 1,
        allocatedTotalUsd: '10',
        remainingUnallocatedUsd: '0.27',
        warnings: ['Allocation total does not exactly equal the parent withdrawal amount.'],
      }}
      withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt={false} canMarkPaidMobile={false} onRefresh={() => undefined}
    />)
    expect(html).toContain('Payout consistency warning')
    expect(html).toContain('Action blocked')
    expect(html).toContain('No payout operation should be offered')
  })

  it('renders historical methods from immutable snapshots and no payout action controls', () => {
    const html = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27"
      allocations={[{
        ...allocations[0],
        methodCode: 'retired_method',
        methodDisplayName: 'Renamed historical method',
        destinationType: 'account_identifier',
        destinationLabel: 'Account identifier',
        destination: '••••3057',
        destinationContextLabel: null,
        destinationContext: null,
        markPaidUsdtEligible: false,
        markPaidUsdtEligibilityReason: 'wrong_method',
      }]}
      summary={{ ...summary, allocationCount: 1 }}
      withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt={false} canMarkPaidMobile={false} onRefresh={() => undefined}
    />)
    expect(html).toContain('Renamed historical method')
    expect(html).toContain('Account identifier: ••••3057')
    expect(html).not.toMatch(/Mark allocation paid|Mark allocation failed|Reveal payment destination/)
  })

  it('presents paid and failed reconciliation states with safe immutable failure history', () => {
    const paid = {
      ...allocations[0],
      state: 'paid',
      paidAt: '2026-09-18T10:10:00.000Z',
      reconciliation: {
        state: 'paid' as const,
        label: 'Paid evidence recorded',
        guidance: 'This allocation delivered value and is never failure-eligible.',
        failurePotentiallyEligible: false,
        failureEligibilityReason: 'payout_evidence_present',
        requiresRecovery: false,
      },
    }
    const failed = {
      ...allocations[1],
      state: 'failed',
      failedAt: '2026-09-18T10:11:00.000Z',
      failureRecord: {
        category: 'provider_rejected', reason: 'Provider confirmed no delivery.',
        actorEmail: 'finance@example.invalid', requestId: 'request-failed-1',
        failedAt: '2026-09-18T10:11:00.000Z',
      },
      markFailedEligible: false,
      markFailedEligibilityReason: 'allocation_not_processing',
      reconciliation: {
        state: 'failed_confirmed_unpaid' as const,
        label: 'Failed — confirmed unpaid',
        guidance: 'No value was delivered. Keep parent cashback reserved until a guarded recovery is completed.',
        failurePotentiallyEligible: false,
        failureEligibilityReason: 'allocation_not_processing',
        requiresRecovery: true,
      },
    }
    const html = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27" allocations={[paid, failed]}
      summary={{
        ...summary,
        stateSummary: 'Partial success requires reconciliation',
        reconciliationState: 'requires_reconciliation',
        reconciliationSummary: 'Partial success requires reconciliation; paid value must not be released',
      }}
      withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt={false}
      canMarkPaidMobile={false} onRefresh={() => undefined} />)
    expect(html).toContain('Paid evidence recorded')
    expect(html).toContain('Failed — confirmed unpaid')
    expect(html).toContain('paid value must not be released')
    expect(html).toContain('Provider rejected before delivery')
    expect(html).toContain('Provider confirmed no delivery.')
    expect(html).toContain('Cashback remains reserved. Recovery must be handled separately.')
    expect(html).not.toMatch(/Mark failed|Retry failed allocation|Release cashback|Finalize withdrawal/)
  })

  it('shows reveal only for finance-capable, server-eligible allocation presentation', () => {
    const allowed = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27" allocations={allocations} summary={summary}
      withdrawalId={10} canRevealDestination canMarkPaidUsdt={false} canMarkPaidMobile={false} onRefresh={() => undefined} />)
    expect(allowed).toContain('Reveal destination')
    const ineligible = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27"
      allocations={[{ ...allocations[0], revealEligible: false }]}
      summary={summary} withdrawalId={10} canRevealDestination canMarkPaidUsdt={false} canMarkPaidMobile={false}
      onRefresh={() => undefined} />)
    expect(ineligible).not.toContain('Reveal destination')
  })

  it('shows the paid-recording control only for finance-capable server-eligible USDT allocations', () => {
    const allowed = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27" allocations={allocations} summary={summary}
      withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt canMarkPaidMobile={false}
      onRefresh={() => undefined} />)
    expect(allowed).toContain('Mark paid')
    const ineligible = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27"
      allocations={[{ ...allocations[0], markPaidUsdtEligible: false }]}
      summary={summary} withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt canMarkPaidMobile={false}
      onRefresh={() => undefined} />)
    expect(ineligible).not.toContain('Mark paid')
  })

  it('keeps sensitive response state out of browser persistence and URLs', () => {
    const source = readFileSync(resolve('admin/app/RevealAllocationDestination.tsx'), 'utf8')
    const api = readFileSync(resolve('admin/app/api.ts'), 'utf8')
    expect(source).not.toMatch(/localStorage|sessionStorage|URLSearchParams/)
    expect(api).toContain("cache: 'no-store'")
    expect(source).not.toMatch(/Mark allocation paid|Mark allocation failed/)
  })

  it('shows the mobile paid-recording control only for finance-capable server-eligible allocations', () => {
    const allowed = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27" allocations={allocations} summary={summary}
      withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt={false} canMarkPaidMobile
      onRefresh={() => undefined} />)
    expect(allowed).toContain('Mark paid')
    const ineligible = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27"
      allocations={[{ ...allocations[1], markPaidMobileEligible: false }]}
      summary={summary} withdrawalId={10} canRevealDestination={false}
      canMarkPaidUsdt={false} canMarkPaidMobile onRefresh={() => undefined} />)
    expect(ineligible).not.toContain('Mark paid')
  })

  it('shows one generic Mark failed control only for finance-capable, server-eligible allocations', () => {
    const allowed = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27" allocations={allocations} summary={summary}
      withdrawalId={10} canRevealDestination={false} canMarkPaidUsdt={false}
      canMarkPaidMobile={false} canMarkFailed onRefresh={() => undefined} />)
    expect(allowed.match(/Mark failed/g)).toHaveLength(2)
    const ineligible = renderToStaticMarkup(<WithdrawalAllocationsPanel
      parentAmountUsd="10.27"
      allocations={allocations.map(allocation => ({ ...allocation, markFailedEligible: false }))}
      summary={summary} withdrawalId={10} canRevealDestination={false}
      canMarkPaidUsdt={false} canMarkPaidMobile={false} canMarkFailed
      onRefresh={() => undefined} />)
    expect(ineligible).not.toContain('Mark failed')
  })
})
