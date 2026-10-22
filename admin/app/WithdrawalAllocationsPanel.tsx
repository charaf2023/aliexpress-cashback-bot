import {
  EMPTY_VALUE,
  adminStatus,
  formatAdminAmount,
  formatAdminDate,
  formatAdminUsd,
} from './presentation'
import { RevealAllocationDestination } from './RevealAllocationDestination'
import { MarkUsdtAllocationPaid } from './MarkUsdtAllocationPaid'
import { MarkMobileAllocationPaid } from './MarkMobileAllocationPaid'
import { MarkManualAllocationPaid } from './MarkManualAllocationPaid'
import { MarkAllocationFailed } from './MarkAllocationFailed'
import { RetryFailedAllocation } from './RetryFailedAllocation'
import { RequestAllocationReplacement } from './RequestAllocationReplacement'
import { FinalizeWithdrawalPaid } from './FinalizeWithdrawalPaid'
import { CONFIRMED_UNPAID_FAILURE_LABELS, isConfirmedUnpaidFailureCategory } from '../shared/allocation-failure'

export interface WithdrawalAllocationView {
  id: number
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
  processingAt: string | null
  paidAt: string | null
  failedAt: string | null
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
  revealEligible: boolean
  revealEligibilityReason: string
  markPaidUsdtEligible: boolean
  markPaidUsdtEligibilityReason: string
  markPaidMobileEligible: boolean
  markPaidMobileEligibilityReason: string
  markPaidManualEligible?: boolean
  markFailedEligible: boolean
  markFailedEligibilityReason: string
  retryEligible?: boolean
  retryEligibilityReason?: string
  retryCount?: number
  supersedesAllocationId?: number | null
  supersededByAllocationId?: number | null
  effectiveForPayout?: boolean
  reconciliation: {
    state: 'pending' | 'processing' | 'paid' | 'failed_confirmed_unpaid' | 'cancelled' | 'unknown'
    label: string
    guidance: string
    failurePotentiallyEligible: boolean
    failureEligibilityReason: string
    requiresRecovery: boolean
  }
  consistency: { valid: boolean; warnings: string[] }
}

export interface WithdrawalAllocationSummaryView {
  model: 'split' | 'legacy'
  valid: boolean
  actionSafe: boolean
  allocationCount: number
  allocatedTotalUsd: string
  remainingUnallocatedUsd: string
  overallocatedUsd: string
  reservedCashbackUsd: string
  stateSummary: string
  reconciliationState: string
  reconciliationSummary: string
  parentFinalizationEligible: boolean
  parentFinalizationReason: string
  warnings: string[]
}

function AllocationBadge({ value }: { value: string }) {
  const presentation = adminStatus('allocation', value)
  const className = presentation.known
    ? value.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
    : 'unknown'
  return <span className={`badge ${className}`}>{presentation.label}</span>
}

export function WithdrawalAllocationsPanel({
  parentAmountUsd,
  allocations,
  summary,
  withdrawalId,
  canRevealDestination,
  canMarkPaidUsdt,
  canMarkPaidMobile,
  canMarkFailed,
  canFinalize,
  onRefresh,
}: {
  parentAmountUsd: string
  allocations: WithdrawalAllocationView[]
  summary: WithdrawalAllocationSummaryView
  withdrawalId: number
  canRevealDestination: boolean
  canMarkPaidUsdt: boolean
  canMarkPaidMobile: boolean
  canMarkFailed?: boolean
  canFinalize?: boolean
  onRefresh: (message?: string) => void
}) {
  if (summary.model === 'legacy') {
    return <section className="status-panel block">
      <h2>Payout allocations</h2>
      <p className="inline-empty">Historical single-method withdrawal; no split payout allocations exist.</p>
    </section>
  }

  return <section className="status-panel block allocation-panel">
    <h2>Payout allocations</h2>
    <div className="detail-grid allocation-summary">
      <div><span>Parent total</span><strong>{formatAdminUsd(parentAmountUsd)}</strong></div>
      <div><span>Allocated total</span><strong>{formatAdminUsd(summary.allocatedTotalUsd)}</strong></div>
      <div><span>Remaining / unallocated</span><strong>{formatAdminUsd(summary.remainingUnallocatedUsd)}</strong></div>
      <div><span>Over-allocated</span><strong>{formatAdminUsd(summary.overallocatedUsd)}</strong></div>
      <div><span>Reserved cashback</span><strong>{formatAdminUsd(summary.reservedCashbackUsd)}</strong></div>
      <div><span>Allocation count</span><strong>{summary.allocationCount}</strong></div>
      <div><span>Allocation states</span><strong>{summary.stateSummary}</strong></div>
      <div><span>Reconciliation</span><strong>{summary.reconciliationSummary}</strong></div>
      <div><span>Finalization readiness</span><strong>{summary.parentFinalizationEligible ? 'Ready' : `Not ready: ${summary.parentFinalizationReason}`}</strong></div>
      <div><span>Consistency</span><strong className={summary.valid ? 'consistency-valid' : 'consistency-invalid'}>{summary.valid ? 'Valid' : 'Action blocked'}</strong></div>
    </div>
    <div className="notice allocation-reconciliation-notice">
      <strong>Failure means confirmed no value delivered.</strong>
      <span>If a provider timed out, a transaction reference is missing, or the payment outcome is uncertain, keep the allocation Processing and reconcile it. Do not treat uncertainty as failure.</span>
      <span>Mark Failed is available only after an explicit finance attestation that no value was delivered. Finalization is available only when every effective allocation is paid with valid evidence.</span>
    </div>
    <div className="allocation-finalization-action"><FinalizeWithdrawalPaid withdrawalId={withdrawalId} summary={summary} parentAmountUsd={parentAmountUsd} canFinalize={Boolean(canFinalize)} onRefresh={onRefresh} /></div>
    {!summary.valid && <div className="notice error allocation-warning" role="alert">
      <strong>Payout consistency warning</strong>
      <span>No payout operation should be offered for this withdrawal until every warning is resolved.</span>
      <ul>{summary.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
    </div>}
    {allocations.length === 0
      ? <p className="inline-empty">No payout allocations.</p>
      : <div className="table-shell allocation-table"><table>
        <thead><tr>
          <th>Allocation</th><th>Method</th><th>Allocated USD</th><th>Payout currency</th>
          <th>Status</th><th>Masked destination</th><th>Created</th><th>Processing</th>
          <th>Paid</th><th>Failed</th><th>Payout evidence</th><th>Reconciliation guidance</th><th>Sensitive access</th><th>Financial action</th><th>Consistency</th>
        </tr></thead>
        <tbody>{allocations.map((allocation) => <tr key={allocation.id}>
          <td className="primary">#{allocation.id}</td>
          <td><strong>{allocation.methodDisplayName}</strong><small className="cell-note">{allocation.methodCode}</small></td>
          <td>{formatAdminUsd(allocation.amountUsd)}</td>
          <td>{allocation.payoutCurrency}</td>
          <td><AllocationBadge value={allocation.state} /></td>
          <td><strong>{allocation.destinationLabel}: {allocation.destination}</strong>
            {allocation.destinationContextLabel && <small className="cell-note">{allocation.destinationContextLabel}: {allocation.destinationContext ?? EMPTY_VALUE}</small>}
          </td>
          <td>{formatAdminDate(allocation.createdAt)}</td>
          <td>{formatAdminDate(allocation.processingAt)}</td>
          <td>{formatAdminDate(allocation.paidAt)}</td>
          <td>{formatAdminDate(allocation.failedAt)}</td>
          <td>{allocation.payoutEvidence
            ? <><strong>{formatAdminAmount(allocation.payoutEvidence.actualPayoutAmount, allocation.payoutEvidence.actualPayoutCurrency)}</strong>
              <small className="cell-note">Reference: {allocation.payoutEvidence.maskedExternalReference ?? EMPTY_VALUE}</small>
              {allocation.payoutEvidence.exchangeRate && <small className="cell-note">Rate: {allocation.payoutEvidence.exchangeRate} DZD/USD</small>}
              {allocation.payoutEvidence.exchangeRateSource && <small className="cell-note">Rate source: {allocation.payoutEvidence.exchangeRateSource}</small>}
              {allocation.payoutEvidence.exchangeRateQuotedAt && <small className="cell-note">Rate quoted: {formatAdminDate(allocation.payoutEvidence.exchangeRateQuotedAt)}</small>}
              <small className="cell-note">Recorded: {formatAdminDate(allocation.payoutEvidence.paidAt)}</small></>
            : 'Not recorded'}</td>
          <td><strong>{allocation.reconciliation.label}</strong>
            <small className="cell-note">{allocation.reconciliation.guidance}</small>
            <small className="cell-note">Failure decision: {allocation.markFailedEligible
              ? 'Eligible only after confirmed-unpaid finance attestation'
              : 'Not eligible'}</small>
            {allocation.failureRecord && <>
              <small className="cell-note">Category: {isConfirmedUnpaidFailureCategory(allocation.failureRecord.category)
                ? CONFIRMED_UNPAID_FAILURE_LABELS[allocation.failureRecord.category]
                : 'Unknown'}</small>
              <small className="cell-note">Reason: {allocation.failureRecord.reason}</small>
              <small className="cell-note">Failed: {formatAdminDate(allocation.failureRecord.failedAt)}</small>
              <small className="cell-note">Actor: {allocation.failureRecord.actorEmail ?? 'Authenticated finance administrator'}</small>
              <small className="cell-note">Cashback remains reserved. Recovery must be handled separately.</small>
            </>}
            {allocation.state === 'failed' && <small className="cell-note">Retry attempts: {allocation.retryCount ?? 0}</small>}
            {allocation.supersededByAllocationId && <small className="cell-note">Replaced by allocation #{allocation.supersededByAllocationId}; excluded from effective payout plan.</small>}
            {allocation.supersedesAllocationId && <small className="cell-note">Replacement for allocation #{allocation.supersedesAllocationId}.</small>}
          </td>
          <td><RevealAllocationDestination withdrawalId={withdrawalId}
            allocation={allocation} canReveal={canRevealDestination}
            onClose={onRefresh} /></td>
          <td><MarkUsdtAllocationPaid withdrawalId={withdrawalId}
            allocation={allocation} canMarkPaid={canMarkPaidUsdt}
            onRefresh={onRefresh} />
            <MarkMobileAllocationPaid withdrawalId={withdrawalId}
              allocation={allocation} canMarkPaid={canMarkPaidMobile}
              onRefresh={onRefresh} />
            <MarkManualAllocationPaid withdrawalId={withdrawalId}
              allocation={allocation} canMarkPaid={canMarkPaidMobile}
              onRefresh={onRefresh} />
            <MarkAllocationFailed withdrawalId={withdrawalId}
              allocation={allocation} canMarkFailed={Boolean(canMarkFailed)}
              onRefresh={onRefresh} />
            <RetryFailedAllocation withdrawalId={withdrawalId}
              allocation={allocation} canRetry={Boolean(canMarkFailed)} onRefresh={onRefresh} />
            <RequestAllocationReplacement withdrawalId={withdrawalId}
              allocation={allocation} canRequest={Boolean(canMarkFailed)} onRefresh={onRefresh} />
          </td>
          <td className={allocation.consistency.valid ? 'consistency-valid' : 'consistency-invalid'}>
            {allocation.consistency.valid ? 'Valid' : allocation.consistency.warnings.join(' ')}
          </td>
        </tr>)}</tbody>
      </table></div>}
  </section>
}
