import { useState } from 'react'
import { adminGet, adminSensitivePost } from './api'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

type RevealedDestination =
  | { type: 'usdt_wallet'; walletAddress: string; walletNetwork: string }
  | { type: 'mobile_topup'; phoneNumber: string; mobileOperator: string }
  | { type: 'manual_payout'; fields: Array<{ key: string; label: string; value: string }> }

interface RevealResponse {
  status: 'revealed'
  allocationId: number
  methodCode: string
  destination: RevealedDestination
}

export function RevealAllocationDestination({
  withdrawalId,
  allocation,
  canReveal,
  onClose,
}: {
  withdrawalId: number
  allocation: WithdrawalAllocationView
  canReveal: boolean
  onClose: (message?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [destination, setDestination] = useState<RevealedDestination | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!canReveal || !allocation.revealEligible) return null

  const close = () => {
    const viewed = destination !== null
    setDestination(null)
    setReason('')
    setError('')
    setOpen(false)
    onClose(viewed ? 'Destination view was audited.' : undefined)
  }

  const reveal = async () => {
    const safeReason = reason.trim()
    if (safeReason.length < 3 || safeReason.length > 500) {
      setError('Enter a reason between 3 and 500 characters.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const csrf = await adminGet<{ csrfToken: string }>('/api/admin/csrf')
      const result = await adminSensitivePost<RevealResponse>(
        '/api/admin/actions/withdrawals/' + withdrawalId
          + '/allocations/' + allocation.id + '/reveal-destination',
        { reason: safeReason },
        csrf.csrfToken,
      )
      setDestination(result.destination)
    } catch (caught) {
      setDestination(null)
      setError(caught instanceof Error ? caught.message : 'Destination could not be revealed.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
      Reveal destination
    </button>
    {open && <div className="dialog-backdrop" role="presentation">
      <section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true" aria-labelledby={'reveal-title-' + allocation.id}>
        <h3 id={'reveal-title-' + allocation.id}>Reveal payout destination</h3>
        <p>Finance-only sensitive access. Viewing is audited and does not start or complete a payment.</p>
        <dl>
          <div><dt>Allocation</dt><dd>#{allocation.id}</dd></div>
          <div><dt>Method</dt><dd>{allocation.methodDisplayName}</dd></div>
          <div><dt>Allocated USD</dt><dd>{allocation.amountUsd}</dd></div>
        </dl>
        {!destination && <label>
          Reason
          <textarea value={reason} maxLength={500} disabled={busy}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Preparing external payout" />
        </label>}
        {destination?.type === 'usdt_wallet' && <div className="revealed-destination">
          <span>Wallet address</span><strong>{destination.walletAddress}</strong>
          <span>Network</span><strong>{destination.walletNetwork}</strong>
        </div>}
        {destination?.type === 'mobile_topup' && <div className="revealed-destination">
          <span>Phone number</span><strong>{destination.phoneNumber}</strong>
          <span>Operator</span><strong>{destination.mobileOperator}</strong>
        </div>}
        {destination?.type === 'manual_payout' && <div className="revealed-destination">
          {destination.fields.map(field => <div key={field.key}><span>{field.label}</span><strong>{field.value}</strong></div>)}
        </div>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {!destination && <button type="button" disabled={busy} onClick={reveal}>
            {busy ? 'Verifying...' : 'Reveal audited destination'}
          </button>}
          <button type="button" className="secondary-button" onClick={close}>Close and clear</button>
        </div>
      </section>
    </div>}
  </>
}
