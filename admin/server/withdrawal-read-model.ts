export interface WithdrawalProcessingFacts {
  status: string
  itemCount: number
  ownerMismatchCount: number
  otherActiveMappingCount: number
  reservedItemCount: number
  mappedSnapshotTotalMatches: boolean
  itemAmountsValid: boolean
  payoutExists: boolean
  supportedMethod: boolean
  destinationComplete: boolean
  allocationStateReady?: boolean
}

export interface WithdrawalRejectionFacts {
  status: string
  itemCount: number
  ownerMismatchCount: number
  otherActiveMappingCount: number
  reservedItemCount: number
  mappedSnapshotTotalMatches: boolean
  itemAmountsValid: boolean
  payoutExists: boolean
}

/** Informational only. The database action function rechecks every invariant. */
export function describeWithdrawalProcessingEligibility(facts: WithdrawalProcessingFacts) {
  const warnings: string[] = []
  if (facts.itemCount < 1) warnings.push('No mapped cashback items exist.')
  if (facts.ownerMismatchCount > 0) warnings.push('A mapped cashback item belongs to another customer.')
  if (facts.otherActiveMappingCount > 0) warnings.push('A mapped cashback item is linked to another active withdrawal.')
  if (facts.reservedItemCount !== facts.itemCount) warnings.push('Not every mapped cashback item is reserved for withdrawal.')
  if (!facts.mappedSnapshotTotalMatches) warnings.push('The mapped cashback snapshot total does not match the requested amount.')
  if (!facts.itemAmountsValid) warnings.push('Mapped USD cashback amounts are inconsistent.')
  if (facts.payoutExists) warnings.push('A payout record already exists.')
  if (!facts.supportedMethod) warnings.push('The withdrawal method is not supported.')
  if (!facts.destinationComplete) warnings.push('Required payout destination data is incomplete.')
  if (facts.allocationStateReady === false) warnings.push('Not every payout allocation is pending.')
  return {
    eligible: facts.status === 'requested' && warnings.length === 0,
    reasonCode: facts.status !== 'requested' ? 'not_requested' : warnings.length > 0 ? 'inconsistent' : 'eligible',
    warnings,
  }
}

/** Informational only. The database rejection function rechecks every invariant under lock. */
export function describeWithdrawalRejectionEligibility(facts: WithdrawalRejectionFacts) {
  const warnings: string[] = []
  if (facts.itemCount < 1) warnings.push('No mapped cashback items exist.')
  if (facts.ownerMismatchCount > 0) warnings.push('A mapped cashback item belongs to another customer.')
  if (facts.otherActiveMappingCount > 0) warnings.push('A mapped cashback item is linked to another active withdrawal.')
  if (facts.reservedItemCount !== facts.itemCount) warnings.push('Not every mapped cashback item is reserved for withdrawal.')
  if (!facts.mappedSnapshotTotalMatches) warnings.push('The mapped cashback snapshot total does not match the requested amount.')
  if (!facts.itemAmountsValid) warnings.push('Mapped USD cashback amounts are inconsistent.')
  if (facts.payoutExists) warnings.push('A payout record already exists.')
  return {
    eligible: facts.status === 'requested' && warnings.length === 0,
    reasonCode: facts.status !== 'requested' ? 'not_requested' : warnings.length > 0 ? 'inconsistent' : 'eligible',
    warnings,
  }
}
