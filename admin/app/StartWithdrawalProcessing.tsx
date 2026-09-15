import { useEffect, useRef, useState } from 'react'
import { adminGet, adminPost, AdminApiError } from './api'
import { formatAdminUsd, payoutMethodLabel } from './presentation'

export interface ProcessingSummary {
  id: number
  amountUsd: string
  method: string
  destination: string
  itemCount: number
  startProcessingEligible: boolean
  canStartProcessing: boolean
}

export function StartWithdrawalProcessing({ withdrawal, onRefresh }: {
  withdrawal: ProcessingSummary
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
  if (!withdrawal.startProcessingEligible || !withdrawal.canStartProcessing) return null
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
      await adminPost('/api/admin/actions/withdrawals/' + withdrawal.id + '/start-processing', request.current, csrf.csrfToken)
      setOpen(false)
      onRefresh('Processing started. No money was sent. Current withdrawal state has been reloaded.')
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 409) {
        setOpen(false)
        onRefresh('The withdrawal no longer meets the processing preconditions. Current state has been reloaded.')
      } else {
        setError((caught instanceof Error ? caught.message : 'Action unavailable.') + ' If the response was lost, submit again to replay the same request safely.')
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return <div className="detail-actions">
    <button type="button" className="secondary-button" onClick={() => setOpen(true)}>Start processing</button>
    <dialog ref={dialog} className="action-dialog" onCancel={event => { if (busy) event.preventDefault(); else setOpen(false) }} onClose={() => setOpen(false)}>
      <h2>Start withdrawal processing</h2>
      <dl><dt>Withdrawal</dt><dd>#{withdrawal.id}</dd><dt>Requested amount</dt><dd>{formatAdminUsd(withdrawal.amountUsd)} (exact USD: {withdrawal.amountUsd})</dd><dt>Method</dt><dd>{payoutMethodLabel(withdrawal.method)}</dd><dt>Masked destination</dt><dd>{withdrawal.destination}</dd><dt>Reserved cashback items</dt><dd>{withdrawal.itemCount}</dd></dl>
      <p>This begins the payout-handling phase. <strong>No money is sent by this action.</strong> Cashback remains reserved.</p>
      <label htmlFor="processing-reason">Required reason</label>
      <textarea id="processing-reason" value={reason} onChange={event => setReason(event.target.value)} minLength={3} maxLength={500} disabled={busy || request.current !== null}/>
      {error && <p role="alert">{error}</p>}
      <div className="detail-actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="button" disabled={busy || reason.trim().length < 3} onClick={submit}>{busy ? 'Submitting...' : 'Confirm start processing'}</button></div>
    </dialog>
  </div>
}
