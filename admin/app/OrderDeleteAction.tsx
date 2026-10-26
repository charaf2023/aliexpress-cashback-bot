import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { adminGet, adminPost, AdminApiError } from './api'

const blockers: Record<string, string> = {
  processed_order: 'This order has already been processed or verified. Its history must be retained.',
  history_present: 'This order has provider, notification, audit, reconciliation, or financial history and cannot be deleted.',
}

export function canSubmitOrderDelete(reason: string, confirmation: string, acknowledged: boolean): boolean {
  const value = reason.trim()
  return value.length >= 3 && value.length <= 500 && confirmation === 'DELETE' && acknowledged
}

export function OrderDeleteAction({ orderId, customer, status, itemCount, canDelete }: {
  orderId: string; customer: string; status: string; itemCount: number; canDelete: boolean
}) {
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (open) dialog.current?.showModal(); else dialog.current?.close() }, [open])
  if (!canDelete) return null
  const ready = canSubmitOrderDelete(reason, confirmation, acknowledged)
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true); setError('')
    try {
      const { csrfToken } = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      await adminPost(`/api/admin/actions/orders/${encodeURIComponent(orderId)}/delete`,
        { reason: reason.trim(), confirmation, acknowledged }, csrfToken)
      setOpen(false)
      navigate('/orders', { state: { notice: 'Order deleted. Its reason and prior status were retained in the Admin audit trail.' } })
    } catch (cause) {
      setError(cause instanceof AdminApiError ? blockers[cause.code ?? ''] ?? cause.message
        : 'The order could not be deleted. No order state was changed.')
    } finally { setBusy(false) }
  }
  return <section className="customer-closure-panel">
    <h2>Delete erroneous order</h2>
    <p>Only untouched, unprocessed claims without provider or financial history can be deleted. All other orders are retained.</p>
    <button className="danger-button" type="button" onClick={() => {
      setReason(''); setConfirmation(''); setAcknowledged(false); setError(''); setOpen(true)
    }}>Delete order</button>
    <dialog ref={dialog} className="customer-closure-dialog" onClose={() => setOpen(false)} aria-labelledby="order-delete-title">
      <h2 id="order-delete-title">Delete order {orderId}?</h2>
      <p>Customer: {customer}. Status: {status}. Cashback items: {itemCount}. Financial dependencies: {itemCount > 0 ? 'present; deletion will be blocked' : 'checked by the server before deletion'}. This action cannot simply be undone.</p>
      <label>Reason (required)<textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required/></label>
      <label>Type DELETE to confirm<input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off"/></label>
      <label className="customer-closure-ack"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)}/><span>I understand that the order will disappear from the customer’s Orders and the deletion cannot simply be undone.</span></label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="customer-closure-actions"><button className="secondary-button" type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button className="danger-button" type="button" disabled={!ready || busy} onClick={() => void submit()}>{busy ? 'Deleting…' : 'Delete order'}</button></div>
    </dialog>
  </section>
}
