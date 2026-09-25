import {
  addExactUsd,
  compareExactUsd,
  exactUsdFromMinor,
  exactUsdToMinor,
  isPositiveExactUsd,
  normalizeExactUsd,
} from '../../src/withdrawals/exact-decimal'
export {
  CONFIRMED_UNPAID_FAILURE_CATEGORIES,
  isConfirmedUnpaidFailureCategory,
  type ConfirmedUnpaidFailureCategory,
} from '../shared/allocation-failure'

export const ALLOCATION_STATES = [
  'pending',
  'processing',
  'paid',
  'failed',
  'cancelled',
] as const

export type AllocationState = typeof ALLOCATION_STATES[number]

export interface SafeWithdrawalAllocation {
  id: number
  withdrawalRequestId: number
  methodCode: string
  methodDisplayName: string
  payoutCurrency: string
  destinationType: string
  destinationLabel: string
  destination: string
  destinationContextLabel: string | null
  destinationContext: string | null
  amountUsd: string
  state: string
  createdAt: string
  updatedAt: string
  processingAt: string | null
  paidAt: string | null
  failedAt: string | null
  cancelledAt: string | null
  payoutEvidence: {
    actualPayoutAmount: string
    actualPayoutCurrency: string
    evidenceType: string
    maskedExternalReference: string | null
    exchangeRate: string | null
    exchangeRateSource: string | null
    exchangeRateQuotedAt: string | null
    actorType: string
    actorEmail: string | null
    paidAt: string
  } | null
  failureRecord: {
    category: string
    reason: string
    actorEmail: string | null
    requestId: string
    failedAt: string
  } | null
  retryCount?: number
  retryEligible?: boolean
  retryEligibilityReason?: string
  supersedesAllocationId?: number | null
  supersededByAllocationId?: number | null
  effectiveForPayout?: boolean
  amountValid: boolean
  methodSnapshotValid: boolean
  destinationSnapshotValid: boolean
}

export interface AllocationConsistency {
  valid: boolean
  warnings: string[]
}

export interface WithdrawalAllocationConsistencyInput {
  withdrawalId: number
  allocationModel: string
  withdrawalStatus: string
  requestedAmountUsd: string
  mappedSnapshotTotalUsd: string
  mappedCurrentTotalUsd: string
  reservedCashbackUsd: string
  mappedItemCount: number
  reservedItemCount: number
  parentPayoutExists: boolean
  allocations: SafeWithdrawalAllocation[]
}

export interface WithdrawalAllocationConsistency {
  model: 'split' | 'legacy'
  valid: boolean
  actionSafe: boolean
  allocationCount: number
  allocatedTotalUsd: string
  remainingUnallocatedUsd: string
  overallocatedUsd: string
  reservedCashbackUsd: string
  stateSummary: string
  reconciliationState: 'not_applicable' | 'inconsistent' | 'pending' | 'processing'
    | 'partial_success' | 'requires_reconciliation' | 'all_paid_ready'
  reconciliationSummary: string
  parentFinalizationEligible: boolean
  parentFinalizationReason: 'eligible' | 'legacy_model' | 'parent_not_processing'
    | 'inconsistent' | 'allocations_not_all_paid' | 'payout_evidence_missing'
  warnings: string[]
  allocationConsistency: Record<number, AllocationConsistency>
}

export interface AllocationReconciliationPresentation {
  state: 'pending' | 'processing' | 'paid' | 'failed_confirmed_unpaid'
    | 'cancelled' | 'unknown'
  label: string
  guidance: string
  failurePotentiallyEligible: boolean
  failureEligibilityReason: 'potentially_eligible' | 'parent_not_processing'
    | 'allocation_not_processing' | 'payout_evidence_present' | 'inconsistent'
  requiresRecovery: boolean
}

function reconciliationPresentationState(
  value: string,
): AllocationReconciliationPresentation['state'] {
  switch (value) {
    case 'pending': return 'pending'
    case 'processing': return 'processing'
    case 'paid': return 'paid'
    case 'failed': return 'failed_confirmed_unpaid'
    case 'cancelled': return 'cancelled'
    default: return 'unknown'
  }
}

function knownAllocationState(value: string): value is AllocationState {
  return (ALLOCATION_STATES as readonly string[]).includes(value)
}

function absoluteDifference(left: string, right: string): string {
  const difference = exactUsdToMinor(left) - exactUsdToMinor(right)
  return exactUsdFromMinor(difference < 0n ? -difference : difference)
}

export function describeAllocationConsistency(
  allocation: SafeWithdrawalAllocation,
  withdrawalId: number,
): AllocationConsistency {
  const warnings: string[] = []
  if (allocation.withdrawalRequestId !== withdrawalId) {
    warnings.push('Allocation does not belong to this withdrawal.')
  }
  try {
    if (!isPositiveExactUsd(normalizeExactUsd(allocation.amountUsd))) {
      warnings.push('Allocated USD amount is not positive.')
    }
  } catch {
    warnings.push('Allocated USD amount is invalid.')
  }
  if (!allocation.amountValid) warnings.push('Allocated USD amount is not a valid finite database numeric.')
  if (!allocation.methodSnapshotValid) warnings.push('Payment-method snapshot is incomplete or invalid.')
  if (!allocation.destinationSnapshotValid) warnings.push('Destination snapshot is structurally invalid.')
  if (!knownAllocationState(allocation.state)) warnings.push('Allocation state is unknown.')
  if (allocation.state === 'processing' && allocation.processingAt === null) {
    warnings.push('Processing allocation has no processing timestamp.')
  }
  if (allocation.state === 'paid' && allocation.paidAt === null) {
    warnings.push('Paid allocation has no paid timestamp.')
  }
  if (allocation.state === 'paid' && allocation.payoutEvidence === null) {
    warnings.push('Paid allocation has no allocation-scoped payout evidence.')
  }
  if (allocation.state !== 'paid' && allocation.payoutEvidence !== null) {
    warnings.push('Payout evidence exists for an allocation not recorded as paid.')
  }
  if (allocation.state === 'failed' && allocation.failedAt === null) {
    warnings.push('Failed allocation has no failed timestamp.')
  }
  if (allocation.state === 'failed' && allocation.failureRecord === null) {
    warnings.push('Failed allocation has no immutable failure event.')
  }
  if (allocation.state === 'cancelled' && allocation.cancelledAt === null) {
    warnings.push('Cancelled allocation has no cancellation timestamp.')
  }
  if (allocation.state === 'pending' && (
    allocation.processingAt !== null || allocation.paidAt !== null
    || allocation.failedAt !== null || allocation.cancelledAt !== null
  )) warnings.push('Pending allocation has unexpected lifecycle timestamps.')
  if (allocation.state === 'processing' && (
    allocation.paidAt !== null || allocation.failedAt !== null || allocation.cancelledAt !== null
  )) warnings.push('Processing allocation has an unexpected terminal timestamp.')
  if (allocation.state === 'paid' && (
    allocation.failedAt !== null || allocation.cancelledAt !== null
  )) warnings.push('Paid allocation has a conflicting terminal timestamp.')
  if (allocation.state === 'failed' && (
    allocation.paidAt !== null || allocation.cancelledAt !== null
  )) warnings.push('Failed allocation has a conflicting terminal timestamp.')
  if (allocation.state === 'cancelled' && (
    allocation.paidAt !== null || allocation.failedAt !== null
  )) warnings.push('Cancelled allocation has a conflicting terminal timestamp.')
  return { valid: warnings.length === 0, warnings }
}

function stateSummary(allocations: SafeWithdrawalAllocation[]): string {
  const counts = new Map<string, number>()
  for (const allocation of allocations) {
    counts.set(allocation.state, (counts.get(allocation.state) ?? 0) + 1)
  }
  const paid = counts.get('paid') ?? 0
  const failed = counts.get('failed') ?? 0
  const processing = counts.get('processing') ?? 0
  if (paid > 0 && failed > 0) return 'Partial success requires reconciliation'
  if (paid > 0 && processing > 0) return 'Partially paid; payout handling continues'
  if (failed > 0) return 'One or more payout legs require reconciliation'
  if (paid === allocations.length && paid > 0) return 'All payout legs recorded as paid'
  if (processing === allocations.length && processing > 0) return 'All payout legs are processing'
  if ((counts.get('pending') ?? 0) === allocations.length && allocations.length > 0) return 'All payout legs are pending'
  if ((counts.get('cancelled') ?? 0) === allocations.length && allocations.length > 0) return 'All payout legs are cancelled'
  return allocations.length === 0 ? 'No payout allocations' : 'Mixed allocation states'
}

function describeParentReconciliation(
  input: WithdrawalAllocationConsistencyInput,
  valid: boolean,
): Pick<WithdrawalAllocationConsistency,
  'reconciliationState' | 'reconciliationSummary'
  | 'parentFinalizationEligible' | 'parentFinalizationReason'> {
  const effective = input.allocations.filter((allocation) => allocation.effectiveForPayout !== false)
  const paid = effective.filter((allocation) => allocation.state === 'paid').length
  const failed = effective.filter((allocation) => allocation.state === 'failed').length
  const processing = effective.filter((allocation) => allocation.state === 'processing').length
  const everyPaid = effective.length > 0 && paid === effective.length
  const everyPaidWithEvidence = everyPaid
    && effective.every((allocation) => allocation.payoutEvidence !== null)

  if (input.allocationModel !== 'split') return {
    reconciliationState: 'not_applicable',
    reconciliationSummary: 'Historical single-method withdrawal',
    parentFinalizationEligible: false,
    parentFinalizationReason: 'legacy_model',
  }
  if (!valid) return {
    reconciliationState: 'inconsistent',
    reconciliationSummary: 'Resolve consistency warnings before any financial decision',
    parentFinalizationEligible: false,
    parentFinalizationReason: everyPaid && !everyPaidWithEvidence
      ? 'payout_evidence_missing'
      : 'inconsistent',
  }
  if (input.withdrawalStatus !== 'processing') return {
    reconciliationState: effective.every((allocation) => allocation.state === 'pending')
      ? 'pending'
      : 'inconsistent',
    reconciliationSummary: 'Parent withdrawal is not in payout processing',
    parentFinalizationEligible: false,
    parentFinalizationReason: 'parent_not_processing',
  }
  if (everyPaidWithEvidence) return {
    reconciliationState: 'all_paid_ready',
    reconciliationSummary: 'All payout legs have immutable paid evidence; future parent finalization may be considered',
    parentFinalizationEligible: true,
    parentFinalizationReason: 'eligible',
  }
  if (failed > 0) return {
    reconciliationState: 'requires_reconciliation',
    reconciliationSummary: paid > 0
      ? 'Partial success requires reconciliation; paid value must not be released'
      : 'One or more confirmed-unpaid payout legs require recovery',
    parentFinalizationEligible: false,
    parentFinalizationReason: 'allocations_not_all_paid',
  }
  if (paid > 0) return {
    reconciliationState: 'partial_success',
    reconciliationSummary: 'Some payout legs are paid; unresolved legs remain reserved and processing',
    parentFinalizationEligible: false,
    parentFinalizationReason: 'allocations_not_all_paid',
  }
  return {
    reconciliationState: processing > 0 ? 'processing' : 'pending',
    reconciliationSummary: processing > 0
      ? 'Payout handling is in progress; uncertain outcomes must remain processing'
      : 'Payout handling has not started',
    parentFinalizationEligible: false,
    parentFinalizationReason: 'allocations_not_all_paid',
  }
}

/**
 * Informational presentation only. A future failure action must repeat its
 * state/evidence checks under database locks and require an explicit finance
 * attestation that no value was delivered.
 */
export function describeAllocationReconciliation(input: {
  withdrawalStatus: string
  allocation: SafeWithdrawalAllocation
  parentConsistencyValid: boolean
  allocationConsistencyValid: boolean
}): AllocationReconciliationPresentation {
  const { allocation } = input
  const base = {
    failurePotentiallyEligible: false,
    requiresRecovery: false,
  }
  if (allocation.state === 'paid') return allocation.payoutEvidence === null
    ? {
        ...base,
        state: 'paid',
        label: 'Inconsistent paid state',
        guidance: 'The allocation is marked paid without immutable payout evidence. Block financial actions and investigate.',
        failureEligibilityReason: 'inconsistent',
      }
    : {
        ...base,
        state: 'paid',
        label: 'Paid evidence recorded',
        guidance: 'This allocation delivered value and is never failure-eligible.',
        failureEligibilityReason: 'payout_evidence_present',
      }
  if (allocation.payoutEvidence !== null) return {
    ...base,
    state: reconciliationPresentationState(allocation.state),
    label: 'Inconsistent payout evidence',
    guidance: 'Payout evidence exists outside the paid state. Block financial actions and investigate.',
    failureEligibilityReason: 'payout_evidence_present',
  }
  if (allocation.state === 'failed') return {
    ...base,
    state: 'failed_confirmed_unpaid',
    label: 'Failed — confirmed unpaid',
    guidance: 'No value was delivered. Keep parent cashback reserved until a guarded recovery is completed.',
    failureEligibilityReason: 'allocation_not_processing',
    requiresRecovery: true,
  }
  if (allocation.state !== 'processing') return {
    ...base,
    state: reconciliationPresentationState(allocation.state),
    label: allocation.state === 'pending'
      ? 'Not yet processing'
      : allocation.state === 'cancelled'
        ? 'Cancelled'
        : 'Unknown allocation state',
    guidance: 'A confirmed-unpaid decision is only relevant while an allocation is processing.',
    failureEligibilityReason: 'allocation_not_processing',
  }
  if (input.withdrawalStatus !== 'processing') return {
    ...base,
    state: 'processing',
    label: 'Parent not processing',
    guidance: 'The allocation and parent lifecycle do not permit a failure decision.',
    failureEligibilityReason: 'parent_not_processing',
  }
  if (!input.parentConsistencyValid || !input.allocationConsistencyValid) return {
    ...base,
    state: 'processing',
    label: 'Consistency review required',
    guidance: 'Resolve consistency warnings. If payment outcome is uncertain, keep this allocation processing.',
    failureEligibilityReason: 'inconsistent',
  }
  return {
    state: 'processing',
    label: 'Processing — outcome must be certain',
    guidance: 'Potential future failure eligibility requires proof that no value was delivered. An uncertain outcome must remain processing.',
    failurePotentiallyEligible: true,
    failureEligibilityReason: 'potentially_eligible',
    requiresRecovery: false,
  }
}

/**
 * Informational read model only. Future payout procedures must recheck every
 * invariant under database locks and must not trust this presentation result.
 */
export function describeWithdrawalAllocationConsistency(
  input: WithdrawalAllocationConsistencyInput,
): WithdrawalAllocationConsistency {
  if (input.allocationModel !== 'split') {
    return {
      model: 'legacy',
      valid: input.allocations.length === 0,
      actionSafe: false,
      allocationCount: input.allocations.length,
      allocatedTotalUsd: '0',
      remainingUnallocatedUsd: input.requestedAmountUsd,
      overallocatedUsd: '0',
      reservedCashbackUsd: input.reservedCashbackUsd,
      stateSummary: 'Historical single-method withdrawal',
      ...describeParentReconciliation(input, input.allocations.length === 0),
      warnings: input.allocations.length === 0
        ? []
        : ['Historical single-method withdrawal unexpectedly contains payout allocations.'],
      allocationConsistency: {},
    }
  }

  const warnings: string[] = []
  const allocationConsistency: Record<number, AllocationConsistency> = {}
  for (const allocation of input.allocations) {
    const result = describeAllocationConsistency(allocation, input.withdrawalId)
    allocationConsistency[allocation.id] = result
    warnings.push(...result.warnings.map((warning) => `Allocation #${allocation.id}: ${warning}`))
  }

  if (input.allocations.length < 1 || input.allocations.length > 5) {
    warnings.push('A split withdrawal must contain between one and five allocations.')
  }

  let allocatedTotalUsd = '0'
  let remainingUnallocatedUsd = '0'
  let overallocatedUsd = '0'
  try {
    const effectiveAllocations = input.allocations.filter((allocation) => allocation.effectiveForPayout !== false)
    allocatedTotalUsd = addExactUsd(effectiveAllocations.map((allocation) => allocation.amountUsd))
    const comparison = compareExactUsd(allocatedTotalUsd, input.requestedAmountUsd)
    if (comparison < 0) remainingUnallocatedUsd = absoluteDifference(input.requestedAmountUsd, allocatedTotalUsd)
    if (comparison > 0) overallocatedUsd = absoluteDifference(input.requestedAmountUsd, allocatedTotalUsd)
    if (comparison !== 0) warnings.push('Allocation total does not exactly equal the parent withdrawal amount.')
  } catch {
    warnings.push('Allocation total could not be calculated from exact decimal values.')
  }

  try {
    if (compareExactUsd(input.mappedSnapshotTotalUsd, input.requestedAmountUsd) !== 0) {
      warnings.push('Mapped cashback snapshot total does not equal the parent withdrawal amount.')
    }
    if (compareExactUsd(input.mappedCurrentTotalUsd, input.mappedSnapshotTotalUsd) !== 0) {
      warnings.push('Current mapped cashback total differs from its withdrawal snapshot.')
    }
  } catch {
    warnings.push('Mapped cashback totals are not valid exact USD decimals.')
  }
  if (input.mappedItemCount < 1) warnings.push('No mapped cashback items exist.')
  if (input.withdrawalStatus === 'requested' || input.withdrawalStatus === 'processing') {
    if (input.reservedItemCount !== input.mappedItemCount) {
      warnings.push('Not every mapped cashback item remains reserved for this active withdrawal.')
    }
    try {
      if (compareExactUsd(input.reservedCashbackUsd, input.requestedAmountUsd) !== 0) {
        warnings.push('Reserved cashback total does not equal the parent withdrawal amount.')
      }
    } catch {
      warnings.push('Reserved cashback total is not a valid exact USD decimal.')
    }
  }
  if (input.parentPayoutExists) {
    warnings.push('A legacy parent-level payout record exists for this split withdrawal.')
  }

  const uniqueWarnings = Array.from(new Set(warnings))
  const reconciliation = describeParentReconciliation(input, uniqueWarnings.length === 0)
  return {
    model: 'split',
    valid: uniqueWarnings.length === 0,
    actionSafe: uniqueWarnings.length === 0
      && (input.withdrawalStatus === 'requested' || input.withdrawalStatus === 'processing'),
    allocationCount: input.allocations.filter((allocation) => allocation.effectiveForPayout !== false).length,
    allocatedTotalUsd,
    remainingUnallocatedUsd,
    overallocatedUsd,
    reservedCashbackUsd: input.reservedCashbackUsd,
    stateSummary: stateSummary(input.allocations),
    ...reconciliation,
    warnings: uniqueWarnings,
    allocationConsistency,
  }
}
