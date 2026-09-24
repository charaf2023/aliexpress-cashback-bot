import { useRef, useState } from 'react'
import { adminGet, AdminApiError, adminSensitivePost } from './api'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

interface RetryResponse { status: 'retry_recorded' | 'duplicate'; resultingState: string; processingAt: string; retryCount: number }

export function RetryFailedAllocation({
  withdrawalId, allocation, canRetry, onRefresh,
}: { withdrawalId: number; allocation: WithdrawalAllocationView; canRetry: boolean; onRefresh: (message?: string) => void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keyRef = useRef<string | null>(null)
  const signatureRef = useRef<string | null>(null)
  if (!canRetry || !allocation.retryEligible) return null
  const close = (force = false) => {
    if (busy && !force) return
    setOpen(false); setReason(''); setConfirmed(false); setError(''); keyRef.current = null; signatureRef.current = null
  }
  const submit = async () => {
    const body = { reason: reason.trim(), confirmRetry: confirmed }
    if (body.reason.length < 3 || body.reason.length > 500) { setError('Enter a 3–500 character reason.'); return }
    if (!confirmed) { setError('Confirm that this reopens the same allocation for another external attempt.'); return }
    const signature = JSON.stringify(body)
    if (!keyRef.current || signatureRef.current !== signature) { keyRef.current = crypto.randomUUID(); signatureRef.current = signature }
    setBusy(true); setError('')
    try {
      const csrf = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const result = await adminSensitivePost<RetryResponse>(`/api/admin/actions/withdrawals/${withdrawalId}/allocations/${allocation.id}/retry`, { ...body, idempotencyKey: keyRef.current }, csrf.csrfToken)
      close(true)
      onRefresh(result.status === 'duplicate' ? 'This retry was already committed; current state was reloaded.' : 'Allocation reopened as Processing. No payment was sent by the application.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Allocation retry could not be recorded.')
      if (caught instanceof AdminApiError && caught.status === 409) onRefresh('The allocation changed or failed a consistency check. Current state was reloaded.')
    } finally { setBusy(false) }
  }
  return <>
    <button type="button" className="secondary-button" onClick={() => setOpen(true)}>Retry payout</button>
    {open && <div className="dialog-backdrop" role="presentation"><section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true">
      <h3>Retry failed allocation</h3>
      <p className="form-error"><strong>This does not send money.</strong> It returns the same allocation to Processing so the payment can be attempted externally again.</p>
      <dl><div><dt>Allocation</dt><dd>#{allocation.id}</dd></div><div><dt>Method</dt><dd>{allocation.methodDisplayName}</dd></div><div><dt>Allocated USD</dt><dd>{allocation.amountUsd}</dd></div><div><dt>Masked destination</dt><dd>{allocation.destination}</dd></div></dl>
      {allocation.failureRecord && <p>Previous failure: {allocation.failureRecord.category} — {allocation.failureRecord.reason}</p>}
      <label>Retry reason<textarea value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} /></label>
      <label className="confirmation-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} /> I understand this reopens the same failed allocation for another external payment attempt.</label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="secondary-button" disabled={busy} onClick={submit}>{busy ? 'Reopening...' : 'Retry payout'}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => close()}>Cancel</button></div>
    </section></div>}
  </>
}
