import { useRef, useState } from 'react'
import { adminGet, AdminApiError, adminSensitivePost } from './api'
import {
  CONFIRMED_UNPAID_FAILURE_CATEGORIES,
  CONFIRMED_UNPAID_FAILURE_LABELS,
  type ConfirmedUnpaidFailureCategory,
} from '../shared/allocation-failure'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

interface FailedResponse {
  status: 'failed_recorded' | 'duplicate'
  allocationId: number
  resultingState: string
  failedAt: string
  failureCategory: string
}

export function MarkAllocationFailed({
  withdrawalId,
  allocation,
  canMarkFailed,
  onRefresh,
}: {
  withdrawalId: number
  allocation: WithdrawalAllocationView
  canMarkFailed: boolean
  onRefresh: (message?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [failureCategory, setFailureCategory] = useState<ConfirmedUnpaidFailureCategory | ''>('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keyRef = useRef<string | null>(null)
  const signatureRef = useRef<string | null>(null)

  if (!canMarkFailed || !allocation.markFailedEligible) return null

  const close = (force = false) => {
    if (busy && !force) return
    setOpen(false)
    setFailureCategory('')
    setReason('')
    setConfirmed(false)
    setError('')
    keyRef.current = null
    signatureRef.current = null
  }

  const submit = async () => {
    const body = {
      failureCategory,
      reason: reason.trim(),
      confirmNoValueDelivered: confirmed,
    }
    if (!failureCategory || body.reason.length < 3 || body.reason.length > 500) {
      setError('Select a confirmed-unpaid category and enter a 3–500 character reason.')
      return
    }
    if (!confirmed) {
      setError('Explicitly confirm that no value was delivered. If uncertain, leave Processing.')
      return
    }
    const signature = JSON.stringify(body)
    if (!keyRef.current || signatureRef.current !== signature) {
      keyRef.current = crypto.randomUUID()
      signatureRef.current = signature
    }
    setBusy(true)
    setError('')
    try {
      const csrf = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const result = await adminSensitivePost<FailedResponse>(
        '/api/admin/actions/withdrawals/' + withdrawalId
          + '/allocations/' + allocation.id + '/mark-failed',
        { ...body, idempotencyKey: keyRef.current },
        csrf.csrfToken,
      )
      close(true)
      onRefresh(result.status === 'duplicate'
        ? 'The confirmed-unpaid decision was already committed; current state was reloaded.'
        : 'Allocation marked Failed. Cashback remains reserved; recovery must be handled separately.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Allocation failure could not be recorded.')
      if (caught instanceof AdminApiError && caught.status === 409) {
        onRefresh('The allocation changed or failed a database consistency check. Current state was reloaded.')
      }
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className="danger-button" onClick={() => setOpen(true)}>
      Mark failed
    </button>
    {open && <div className="dialog-backdrop" role="presentation">
      <section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true"
        aria-labelledby={'mark-allocation-failed-title-' + allocation.id}>
        <h3 id={'mark-allocation-failed-title-' + allocation.id}>Mark allocation failed</h3>
        <p className="form-error"><strong>Use Mark Failed only when you are certain no value was delivered.</strong></p>
        <p>If the outcome is uncertain, leave this allocation Processing.</p>
        <p>Marking Failed does not return cashback or retry the payment.</p>
        <dl>
          <div><dt>Allocation</dt><dd>#{allocation.id}</dd></div>
          <div><dt>Method</dt><dd>{allocation.methodDisplayName}</dd></div>
          <div><dt>Allocated USD</dt><dd>{allocation.amountUsd}</dd></div>
          <div><dt>Current status</dt><dd>{allocation.state}</dd></div>
          <div><dt>Masked destination</dt><dd>{allocation.destination}</dd></div>
        </dl>
        <label>Confirmed-unpaid category
          <select value={failureCategory} disabled={busy}
            onChange={(event) => setFailureCategory(event.target.value as ConfirmedUnpaidFailureCategory | '')}>
            <option value="">Select category</option>
            {CONFIRMED_UNPAID_FAILURE_CATEGORIES.map((category) =>
              <option value={category} key={category}>{CONFIRMED_UNPAID_FAILURE_LABELS[category]}</option>)}
          </select>
        </label>
        <label>Reason and confirmed-unpaid basis
          <textarea value={reason} maxLength={500} disabled={busy}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <label className="confirmation-check">
          <input type="checkbox" checked={confirmed} disabled={busy}
            onChange={(event) => setConfirmed(event.target.checked)} />
          I confirm that no value was delivered for this allocation.
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="danger-button" disabled={busy} onClick={submit}>
            {busy ? 'Recording...' : 'Record confirmed unpaid failure'}
          </button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => close()}>Cancel</button>
        </div>
      </section>
    </div>}
  </>
}
