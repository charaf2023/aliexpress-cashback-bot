import { useEffect, useRef, useState } from 'react'
import { adminGet, adminPost, AdminApiError } from './api'

type Action = 'block' | 'unblock' | 'delete'
type State = 'active' | 'blocked' | 'deleted'
const words: Record<Action, string> = { block: 'BLOCK', unblock: 'UNBLOCK', delete: 'DELETE' }
const titles: Record<Action, string> = { block: 'Block user', unblock: 'Unblock user', delete: 'Delete account' }
const explanations: Record<Action, string> = {
  block: 'Blocking stops sign-in and registration with either linked identity. This account and its history remain. An Owner can unblock it later.',
  unblock: 'Unblocking restores access to this same account and history. Old sessions stay revoked; the customer must sign in again.',
  delete: 'This active account closes. Financial and audit history remains internally. The linked identities may register again as a new account without old balances or orders.',
}
const blockers: Record<string, string> = {
  pending_withdrawal: 'A withdrawal is pending or processing.',
  unsettled_cashback: 'Cashback remains pending, available, or reserved.',
  unsettled_claim: 'An order reference remains unsettled.',
  unresolved_reconciliation: 'Financial reconciliation needs action.',
  already_active: 'This account is already active.', already_blocked: 'This account is already blocked.',
  already_deleted: 'This account is already deleted.', deleted: 'A deleted account cannot be reopened.',
}

export function canSubmitCustomerAccess(action: Action, reason: string, confirmation: string, acknowledged: boolean): boolean {
  const trimmed = reason.trim()
  return trimmed.length >= 3 && trimmed.length <= 500 && confirmation === words[action]
    && (action === 'unblock' || acknowledged)
}

export function CustomerAccountActions({ id, state, onChanged }: { id: number; state: State; onChanged: (state: State) => void }) {
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (action) dialog.current?.showModal(); else dialog.current?.close() }, [action])
  const open = (next: Action) => { setReason(''); setConfirmation(''); setAcknowledged(false); setError(''); setAction(next) }
  const ready = action !== null && canSubmitCustomerAccess(action, reason, confirmation, acknowledged)
  const submit = async () => {
    if (!action || !ready || busy) return
    setBusy(true); setError('')
    try {
      const { csrfToken } = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const result = await adminPost<{ status: State }>(`/api/admin/actions/users/${id}/${action}`,
        { reason: reason.trim(), confirmation, ...(action === 'unblock' ? {} : { acknowledged }) }, csrfToken)
      onChanged(result.status); setAction(null)
    } catch (cause) {
      setError(cause instanceof AdminApiError ? blockers[cause.code ?? ''] ?? cause.message
        : 'Account access was not changed. Try again.')
    } finally { setBusy(false) }
  }
  if (state === 'deleted') return <p className="notice">This historical account was deleted. Its linked identities may create a new account.</p>
  return <section className="customer-closure-panel">
    <h2>Account access</h2>
    <div className="customer-closure-actions">
      {state === 'active' ? <button className="danger-button" type="button" onClick={() => open('block')}>Block user</button>
        : <button className="secondary-button" type="button" onClick={() => open('unblock')}>Unblock user</button>}
      <button className="danger-button" type="button" onClick={() => open('delete')}>Delete account</button>
    </div>
    <dialog ref={dialog} className="customer-closure-dialog" onClose={() => setAction(null)} aria-labelledby="customer-access-title">
      {action && <>
        <h2 id="customer-access-title">{titles[action]} #{id}?</h2>
        <p>{explanations[action]}</p>
        <label>Reason (required)<textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required/></label>
        <label>Type {words[action]} to confirm<input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off"/></label>
        {action !== 'unblock' && <label className="customer-closure-ack"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)}/><span>{action === 'delete'
          ? 'I understand a new account may be created later and previous balances and orders will not transfer.'
          : 'I understand linked identities cannot sign in until unblocked.'}</span></label>}
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className="customer-closure-actions"><button className="secondary-button" type="button" disabled={busy} onClick={() => setAction(null)}>Cancel</button><button className="danger-button" type="button" disabled={!ready || busy} onClick={() => void submit()}>{busy ? 'Working...' : titles[action]}</button></div>
      </>}
    </dialog>
  </section>
}
