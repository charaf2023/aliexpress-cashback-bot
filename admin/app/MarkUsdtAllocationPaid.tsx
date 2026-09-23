import { useRef, useState } from 'react'
import { adminGet, AdminApiError, adminSensitivePost } from './api'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

interface PaidResponse {
  status: 'paid_recorded' | 'duplicate'
  allocationId: number
  resultingState: string
  paidAt: string
}

export function MarkUsdtAllocationPaid({
  withdrawalId,
  allocation,
  canMarkPaid,
  onRefresh,
}: {
  withdrawalId: number
  allocation: WithdrawalAllocationView
  canMarkPaid: boolean
  onRefresh: (message?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [externalReference, setExternalReference] = useState('')
  const [allocatedUsdConfirmation, setAllocatedUsdConfirmation] = useState('')
  const [actualUsdtAmount, setActualUsdtAmount] = useState('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keyRef = useRef<string | null>(null)
  const signatureRef = useRef<string | null>(null)

  if (!canMarkPaid || !allocation.markPaidUsdtEligible) return null

  const close = (force = false) => {
    if (busy && !force) return
    setOpen(false)
    setExternalReference('')
    setAllocatedUsdConfirmation('')
    setActualUsdtAmount('')
    setReason('')
    setConfirmed(false)
    setError('')
    keyRef.current = null
    signatureRef.current = null
  }

  const submit = async () => {
    const body = {
      externalReference: externalReference.trim(),
      allocatedUsdConfirmation: allocatedUsdConfirmation.trim(),
      actualUsdtAmount: actualUsdtAmount.trim(),
      reason: reason.trim(),
    }
    if (!confirmed) {
      setError('Confirm that the external USDT transfer already succeeded.')
      return
    }
    if (body.reason.length < 3 || body.reason.length > 500
      || !/^(0|[1-9]\d*)(\.\d{1,12})?$/.test(body.allocatedUsdConfirmation)
      || !/^(0|[1-9]\d*)(\.\d{1,12})?$/.test(body.actualUsdtAmount)
      || !/^[A-Za-z0-9][A-Za-z0-9._:/+-]{7,255}$/.test(body.externalReference)) {
      setError('Enter the exact amounts, a valid transaction reference, and a 3–500 character reason.')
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
      const result = await adminSensitivePost<PaidResponse>(
        '/api/admin/actions/withdrawals/' + withdrawalId
          + '/allocations/' + allocation.id + '/mark-paid-usdt',
        { ...body, idempotencyKey: keyRef.current },
        csrf.csrfToken,
      )
      close(true)
      onRefresh(result.status === 'duplicate'
        ? 'The recorded payout was already committed; current state was reloaded.'
        : 'USDT payout evidence recorded. The parent withdrawal remains processing.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'USDT payout could not be recorded.')
      if (caught instanceof AdminApiError && caught.status === 409) {
        onRefresh('The allocation changed or failed a database consistency check. Current state was reloaded.')
      }
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className="danger-button" onClick={() => setOpen(true)}>
      Mark paid
    </button>
    {open && <div className="dialog-backdrop" role="presentation">
      <section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true"
        aria-labelledby={'mark-usdt-paid-title-' + allocation.id}>
        <h3 id={'mark-usdt-paid-title-' + allocation.id}>Mark USDT allocation paid</h3>
        <p className="form-error"><strong>This does NOT send USDT.</strong> Use this only after the external transfer has already succeeded.</p>
        <dl>
          <div><dt>Allocation</dt><dd>#{allocation.id}</dd></div>
          <div><dt>Method</dt><dd>USDT</dd></div>
          <div><dt>Allocated USD</dt><dd>{allocation.amountUsd}</dd></div>
          <div><dt>{allocation.destinationContextLabel ?? 'Network'}</dt><dd>{allocation.destinationContext ?? 'Unavailable'}</dd></div>
          <div><dt>Masked destination</dt><dd>{allocation.destination}</dd></div>
        </dl>
        <label>External transaction reference / hash
          <input value={externalReference} maxLength={256} disabled={busy}
            autoComplete="off" onChange={(event) => setExternalReference(event.target.value)} />
        </label>
        <label>Confirm allocated USD amount
          <input value={allocatedUsdConfirmation} inputMode="decimal" disabled={busy}
            autoComplete="off" onChange={(event) => setAllocatedUsdConfirmation(event.target.value)} />
        </label>
        <label>Actual USDT amount
          <input value={actualUsdtAmount} inputMode="decimal" disabled={busy}
            autoComplete="off" onChange={(event) => setActualUsdtAmount(event.target.value)} />
        </label>
        <label>Reason
          <textarea value={reason} maxLength={500} disabled={busy}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <label className="confirmation-check">
          <input type="checkbox" checked={confirmed} disabled={busy}
            onChange={(event) => setConfirmed(event.target.checked)} />
          I confirm the external transfer already succeeded and this evidence is irreversible.
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="danger-button" disabled={busy} onClick={submit}>
            {busy ? 'Recording...' : 'Record completed USDT payment'}
          </button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => close()}>Cancel</button>
        </div>
      </section>
    </div>}
  </>
}
