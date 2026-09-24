import { useRef, useState } from 'react'
import { adminGet, AdminApiError, adminSensitivePost } from './api'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

export function RequestAllocationReplacement({ withdrawalId, allocation, canRequest, onRefresh }: { withdrawalId: number; allocation: WithdrawalAllocationView; canRequest: boolean; onRefresh: (message?: string) => void }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState(''); const [confirmed, setConfirmed] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const keyRef = useRef<string | null>(null)
  if (!canRequest || allocation.state !== 'failed' || allocation.supersededByAllocationId) return null
  const close = () => { if (busy) return; setOpen(false); setReason(''); setConfirmed(false); setError(''); keyRef.current = null }
  const submit = async () => {
    if (reason.trim().length < 3 || reason.trim().length > 500) { setError('Enter a 3–500 character reason.'); return }
    if (!confirmed) { setError('Confirm that the amount remains fixed.'); return }
    keyRef.current ??= crypto.randomUUID(); setBusy(true); setError('')
    try {
      const csrf = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const result = await adminSensitivePost<{ status: string; amountUsd: string; expiresAt: string }>(`/api/admin/actions/withdrawals/${withdrawalId}/allocations/${allocation.id}/request-replacement`, { reason: reason.trim(), confirmFixedAmount: true, idempotencyKey: keyRef.current }, csrf.csrfToken)
      close(); onRefresh(result.status === 'duplicate' ? 'Replacement request already exists; current state was reloaded.' : 'Replacement requested. Waiting for customer confirmation.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Replacement request could not be created.'); if (caught instanceof AdminApiError && caught.status === 409) onRefresh('The allocation changed or already has a replacement request.') } finally { setBusy(false) }
  }
  return <><button type="button" className="secondary-button" onClick={() => setOpen(true)}>Request replacement</button>{open && <div className="dialog-backdrop" role="presentation"><section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true"><h3>Request customer replacement</h3><p><strong>The customer will choose a new enabled method and destination.</strong> The amount remains exactly ${allocation.amountUsd}. No allocation is created until the customer confirms.</p><dl><div><dt>Failed allocation</dt><dd>#{allocation.id}</dd></div><div><dt>Method</dt><dd>{allocation.methodDisplayName}</dd></div><div><dt>Amount</dt><dd>${allocation.amountUsd}</dd></div><div><dt>Masked destination</dt><dd>{allocation.destination}</dd></div></dl><label>Finance reason<textarea value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} /></label><label className="confirmation-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} /> I confirm the replacement amount is fixed to the failed allocation amount.</label>{error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="secondary-button" disabled={busy} onClick={submit}>{busy ? 'Requesting…' : 'Request replacement'}</button><button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button></div></section></div>}</>
}
