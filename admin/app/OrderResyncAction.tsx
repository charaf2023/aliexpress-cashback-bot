import { useRef, useState } from 'react'
import { AdminApiError, adminGet, adminSensitivePost } from './api'

interface OrderResyncResponse {
  status: string
  replayed: boolean
  changedFields: string[]
  warnings: string[]
}

const outcomeMessage: Record<string, string> = {
  UPDATED: 'AliExpress was re-checked and the permitted provisional order state was updated.',
  NO_CHANGE: 'AliExpress was re-checked. No order or cashback lifecycle change was required.',
  NOT_FOUND: 'AliExpress did not return this known order. Local data was left unchanged.',
  NEEDS_FINANCIAL_RECONCILIATION: 'AliExpress reported a conflict with financially committed cashback. No committed entitlement was changed.',
  IDENTITY_CONFLICT: 'AliExpress returned order identity data that conflicts with the local record. Nothing was changed.',
  STALE_PROVIDER_RESPONSE: 'A newer local provider observation already exists. The older response was not applied.',
}

const errorMessage: Record<string, string> = {
  cooldown: 'This order was re-checked recently. Wait one minute before trying again.',
  rate_limited: 'AliExpress is rate limiting requests. Try again later.',
  provider_unavailable: 'AliExpress is temporarily unavailable. No local state was changed.',
  malformed_provider_response: 'AliExpress returned an unsupported response. No local state was changed.',
  identity_conflict: outcomeMessage.IDENTITY_CONFLICT,
  recent_auth_required: 'A fresh Cloudflare Access login is required before re-checking an order.',
}

export function OrderResyncAction({ orderId, canResync, availableAt, onRefresh }: {
  orderId: string
  canResync: boolean
  availableAt: string | null
  onRefresh: (message: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const key = useRef<string | undefined>(undefined)
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const coolingDown = availableAt !== null && Date.parse(availableAt) > Date.now()
  if (!canResync) return null

  const submit = async () => {
    const normalizedReason = reason.trim()
    if (normalizedReason.length < 3 || normalizedReason.length > 500 || !confirmed) {
      setError('Enter a reason, confirm the action, and try again.')
      return
    }
    if (!key.current) key.current = crypto.randomUUID()
    setBusy(true)
    setError('')
    try {
      const csrf = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const result = await adminSensitivePost<OrderResyncResponse>(
        `/api/admin/actions/orders/${encodeURIComponent(orderId)}/resync`,
        { idempotencyKey: key.current, reason: normalizedReason, confirmResync: true },
        csrf.csrfToken,
      )
      dialog.current?.close()
      onRefresh(outcomeMessage[result.status] ?? 'The order re-check completed.')
      setReason('')
      setConfirmed(false)
      key.current = undefined
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.code) {
        setError(errorMessage[caught.code] ?? caught.message)
      } else {
        setError(caught instanceof Error ? caught.message : 'The order re-check failed safely.')
      }
    } finally {
      setBusy(false)
    }
  }

  return <section className="status-panel block">
    <h2>Provider re-check</h2>
    <p>Queries AliExpress for this known order and applies only the shared guarded reconciliation rules.</p>
    <p>Funded, reserved, and paid cashback will not be reduced or rewritten.</p>
    <button type="button" disabled={busy || coolingDown} onClick={() => dialog.current?.showModal()}>
      {coolingDown ? 'Re-check cooldown active' : 'Re-check Order'}
    </button>
    <dialog ref={dialog} onClose={() => setError('')}>
      <h2>Re-check AliExpress order</h2>
      <p>AliExpress will be queried. Provisional state may change; financially committed cashback remains protected.</p>
      <label>Required admin reason
        <textarea value={reason} maxLength={500} disabled={busy}
          onChange={(event) => setReason(event.target.value)} />
      </label>
      <label className="checkbox-row">
        <input type="checkbox" checked={confirmed} disabled={busy}
          onChange={(event) => setConfirmed(event.target.checked)} />
        I confirm this is a provider re-check, not a manual status or cashback edit.
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="detail-actions">
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" disabled={busy} onClick={submit}>{busy ? 'Checking...' : 'Confirm re-check'}</button>
      </div>
    </dialog>
  </section>
}
