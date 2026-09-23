import {
  addExactUsd,
  compareExactUsd,
  exactUsdFromMinor,
  exactUsdToMinor,
  isPositiveExactUsd,
  normalizeExactUsd,
} from '../../src/withdrawals/exact-decimal'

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
  warnings: string[]
  allocationConsistency: Record<number, AllocationConsistency>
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
    allocatedTotalUsd = addExactUsd(input.allocations.map((allocation) => allocation.amountUsd))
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
  return {
    model: 'split',
    valid: uniqueWarnings.length === 0,
    actionSafe: uniqueWarnings.length === 0
      && (input.withdrawalStatus === 'requested' || input.withdrawalStatus === 'processing'),
    allocationCount: input.allocations.length,
    allocatedTotalUsd,
    remainingUnallocatedUsd,
    overallocatedUsd,
    reservedCashbackUsd: input.reservedCashbackUsd,
    stateSummary: stateSummary(input.allocations),
    warnings: uniqueWarnings,
    allocationConsistency,
  }
}
