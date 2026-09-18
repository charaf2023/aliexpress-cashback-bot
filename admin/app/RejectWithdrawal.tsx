import { useEffect, useRef, useState } from 'react'
import { adminGet, adminPost, AdminApiError } from './api'
import { formatAdminUsd, payoutMethodLabel } from './presentation'

export interface RejectionSummary {
  id: number
  amountUsd: string
  method: string
  destination: string
  itemCount: number
  rejectionEligible: boolean
  canReject: boolean
}

export function RejectWithdrawal({ withdrawal, onRefresh }: {
  withdrawal: RejectionSummary
  onRefresh: (message: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const inFlight = useRef(false)
  const request = useRef<{ idempotencyKey: string; reason: string } | null>(null)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
    if (!open && dialog.current?.open) dialog.current?.close()
  }, [open])
  if (!withdrawal.rejectionEligible || !withdrawal.canReject) return null
  const submit = async () => {
    if (inFlight.current) return
    const trimmed = reason.trim()
    if (trimmed.length < 3 || trimmed.length > 500 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
      setError('Enter a plain-text reason between 3 and 500 characters.')
      return
    }
    if (!request.current) request.current = { idempotencyKey: crypto.randomUUID(), reason: trimmed }
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const csrf = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      await adminPost('/api/admin/actions/withdrawals/' + withdrawal.id + '/reject', request.current, csrf.csrfToken)
      setOpen(false)
      onRefresh("Withdrawal rejected. Reserved cashback was returned to the customer's available balance. No payment was sent.")
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 409) {
        setOpen(false)
        onRefresh('The withdrawal no longer meets the rejection preconditions. Current state has been reloaded.')
      } else {
        setError((caught instanceof Error ? caught.message : 'Action unavailable.') + ' If the response was lost, submit again to replay the same request safely.')
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return <div className="detail-actions">
    <button type="button" className="danger-button" onClick={() => setOpen(true)}>Reject withdrawal</button>
    <dialog ref={dialog} className="action-dialog" onCancel={event => { if (busy) event.preventDefault(); else setOpen(false) }} onClose={() => setOpen(false)}>
      <h2>Reject requested withdrawal</h2>
      <dl><dt>Withdrawal</dt><dd>#{withdrawal.id}</dd><dt>Requested amount</dt><dd>{formatAdminUsd(withdrawal.amountUsd)} (exact USD: {withdrawal.amountUsd})</dd><dt>Method</dt><dd>{payoutMethodLabel(withdrawal.method)}</dd><dt>Masked destination</dt><dd>{withdrawal.destination}</dd><dt>Reserved cashback items</dt><dd>{withdrawal.itemCount}</dd></dl>
      <p><strong>Rejecting this withdrawal returns the reserved cashback to the customer's available balance. No payment is sent.</strong></p>
      <label htmlFor="rejection-reason">Required reason</label>
      <textarea id="rejection-reason" value={reason} onChange={event => setReason(event.target.value)} minLength={3} maxLength={500} disabled={busy || request.current !== null}/>
      {error && <p role="alert">{error}</p>}
      <div className="detail-actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="button" className="danger-button" disabled={busy || reason.trim().length < 3} onClick={submit}>{busy ? 'Submitting...' : 'Confirm rejection and release cashback'}</button></div>
    </dialog>
  </div>
}
