import { useEffect, useRef, useState } from 'react'
import { adminGet, adminPost, AdminApiError } from './api'

const BLOCKERS: Record<string, string> = {
  pending_withdrawal: 'Account closure is blocked while a withdrawal is pending or processing.',
  unsettled_cashback: 'Account closure is blocked while cashback is pending, waiting for funding, available, or reserved.',
  unsettled_claim: 'Account closure is blocked while an order reference remains unsettled.',
  unresolved_reconciliation: 'Account closure is blocked by an unresolved financial reconciliation finding.',
  already_closed: 'This customer account has already been closed.',
}

export function canSubmitCustomerClosure(reason: string, confirmation: string, acknowledged: boolean): boolean {
  const trimmed = reason.trim()
  return trimmed.length >= 3 && trimmed.length <= 500 && confirmation === 'DELETE' && acknowledged
}

export function CustomerClosureAction({ id, onClosed }: { id: number; onClosed: () => void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else dialog.current?.close()
  }, [open])
  const ready = canSubmitCustomerClosure(reason, confirmation, acknowledged)
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true); setError('')
    try {
      const { csrfToken } = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      await adminPost(`/api/admin/actions/users/${id}/close`,
        { reason: reason.trim(), confirmation, acknowledged }, csrfToken)
      setOpen(false); setSuccess(true); onClosed()
    } catch (cause) {
      setError(cause instanceof AdminApiError ? BLOCKERS[cause.code ?? ''] ?? cause.message
        : 'Customer account closure could not be completed. No account state was changed.')
    } finally { setBusy(false) }
  }
  return <section className="customer-closure-panel">
    <h2>Close customer account</h2>
    <p>This irreversible action revokes customer access and clears display email/username. Financial, order, audit, and identity-tombstone records remain for integrity and to prevent account recreation.</p>
    {success ? <p role="status">Customer account closed successfully. Historical financial records were preserved.</p>
      : <button className="danger-button" onClick={() => { setError(''); setOpen(true) }}>Delete customer account</button>}
    <dialog ref={dialog} className="customer-closure-dialog" onClose={() => setOpen(false)} aria-labelledby="customer-closure-title">
      <h2 id="customer-closure-title">Delete customer account #{id}?</h2>
      <p>The account will be permanently closed. Sessions are revoked; historical financial and audit records are retained. This cannot simply be undone.</p>
      <label>Reason (required)<textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required/></label>
      <label>Type DELETE to confirm<input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off"/></label>
      <label className="customer-closure-ack"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)}/><span>I understand that this action cannot simply be undone.</span></label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="customer-closure-actions"><button className="secondary-button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button className="danger-button" disabled={!ready || busy} onClick={() => void submit()}>{busy ? 'Closing…' : 'Delete customer'}</button></div>
    </dialog>
  </section>
}
