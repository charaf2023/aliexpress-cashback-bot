import { useRef, useState } from 'react'
import { adminGet, AdminApiError, adminSensitivePost } from './api'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

interface PaidResponse {
  status: 'paid_recorded' | 'duplicate'
  allocationId: number
  resultingState: string
  paidAt: string
}

const EXACT_DECIMAL = /^(0|[1-9]\d{0,29})(\.\d{1,12})?$/
const EXACT_RATE = /^(0|[1-9]\d{0,17})(\.\d{1,12})?$/
const EXACT_DZD = /^(0|[1-9]\d{0,29})(\.\d{1,2})?$/
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const SCALE_12 = 10n ** 12n
const PRODUCT_TO_CENTS = 10n ** 22n

function scaled12(value: string, pattern = EXACT_DECIMAL): bigint | null {
  if (!pattern.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * SCALE_12 + BigInt(fraction.padEnd(12, '0'))
}

/** Informational only; PostgreSQL repeats this exact-decimal calculation authoritatively. */
export function calculateExpectedDzdPreview(amountUsd: string, rate: string): string | null {
  const amount = scaled12(amountUsd)
  const parsedRate = scaled12(rate, EXACT_RATE)
  if (amount === null || parsedRate === null || amount <= 0n || parsedRate <= 0n) return null
  const product = amount * parsedRate
  const cents = (product + PRODUCT_TO_CENTS / 2n) / PRODUCT_TO_CENTS
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`
}

export function MarkMobileAllocationPaid({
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
  const [allocatedUsdConfirmation, setAllocatedUsdConfirmation] = useState('')
  const [usdToDzdRate, setUsdToDzdRate] = useState('')
  const [rateSource, setRateSource] = useState('')
  const [rateQuotedAt, setRateQuotedAt] = useState('')
  const [actualDzdAmount, setActualDzdAmount] = useState('')
  const [externalReference, setExternalReference] = useState('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keyRef = useRef<string | null>(null)
  const signatureRef = useRef<string | null>(null)

  if (!canMarkPaid || !allocation.markPaidMobileEligible) return null
  const expectedDzd = calculateExpectedDzdPreview(allocation.amountUsd, usdToDzdRate.trim())

  const close = (force = false) => {
    if (busy && !force) return
    setOpen(false)
    setAllocatedUsdConfirmation('')
    setUsdToDzdRate('')
    setRateSource('')
    setRateQuotedAt('')
    setActualDzdAmount('')
    setExternalReference('')
    setReason('')
    setConfirmed(false)
    setError('')
    keyRef.current = null
    signatureRef.current = null
  }

  const submit = async () => {
    const body = {
      allocatedUsdConfirmation: allocatedUsdConfirmation.trim(),
      usdToDzdRate: usdToDzdRate.trim(),
      rateSource: rateSource.trim(),
      rateQuotedAt: rateQuotedAt.trim(),
      actualDzdAmount: actualDzdAmount.trim(),
      externalReference: externalReference.trim() || null,
      reason: reason.trim(),
      confirmedExternalTopup: confirmed,
    }
    if (!confirmed) {
      setError('Confirm that the external mobile top-up already succeeded.')
      return
    }
    if (body.reason.length < 3 || body.reason.length > 500
      || !EXACT_DECIMAL.test(body.allocatedUsdConfirmation)
      || !EXACT_RATE.test(body.usdToDzdRate)
      || !EXACT_DZD.test(body.actualDzdAmount)
      || body.rateSource.length < 2 || body.rateSource.length > 100
      || /[\u0000-\u001f\u007f]/.test(body.rateSource)
      || !RFC3339.test(body.rateQuotedAt)
      || body.externalReference !== null
        && !/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$/.test(body.externalReference)) {
      setError('Enter exact amounts, a valid ISO rate timestamp, a safe rate source, and a 3-500 character reason.')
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
          + '/allocations/' + allocation.id + '/mark-paid-mobile',
        { ...body, idempotencyKey: keyRef.current },
        csrf.csrfToken,
      )
      close(true)
      onRefresh(result.status === 'duplicate'
        ? 'The recorded mobile payout was already committed; current state was reloaded.'
        : 'Mobile top-up payout evidence recorded. The parent withdrawal remains processing.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Mobile payout could not be recorded.')
      if (caught instanceof AdminApiError && caught.status === 409) {
        onRefresh('The allocation changed or failed a database consistency check. Current state was reloaded.')
      }
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className="danger-button" onClick={() => {
      setRateQuotedAt(new Date().toISOString())
      setOpen(true)
    }}>
      Mark paid
    </button>
    {open && <div className="dialog-backdrop" role="presentation">
      <section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true"
        aria-labelledby={'mark-mobile-paid-title-' + allocation.id}>
        <h3 id={'mark-mobile-paid-title-' + allocation.id}>Mark Mobile Top-up allocation paid</h3>
        <p className="form-error"><strong>This does not send mobile credit.</strong> Use it only after the external top-up has already succeeded.</p>
        <dl>
          <div><dt>Allocation</dt><dd>#{allocation.id}</dd></div>
          <div><dt>Method</dt><dd>{allocation.methodDisplayName}</dd></div>
          <div><dt>Allocated USD</dt><dd>{allocation.amountUsd}</dd></div>
          <div><dt>{allocation.destinationContextLabel ?? 'Operator'}</dt><dd>{allocation.destinationContext ?? 'Unavailable'}</dd></div>
          <div><dt>Masked destination</dt><dd>{allocation.destination}</dd></div>
          <div><dt>Expected DZD (informational)</dt><dd>{expectedDzd ?? 'Enter a valid rate'}</dd></div>
        </dl>
        <label>Confirm allocated USD amount
          <input value={allocatedUsdConfirmation} inputMode="decimal" disabled={busy}
            autoComplete="off" onChange={(event) => setAllocatedUsdConfirmation(event.target.value)} />
        </label>
        <label>DZD per 1 USD exchange rate
          <input value={usdToDzdRate} inputMode="decimal" disabled={busy}
            autoComplete="off" onChange={(event) => setUsdToDzdRate(event.target.value)} />
        </label>
        <label>Rate source
          <input value={rateSource} maxLength={100} disabled={busy}
            autoComplete="off" onChange={(event) => setRateSource(event.target.value)} />
        </label>
        <label>Rate quotation timestamp (ISO 8601 with timezone)
          <input value={rateQuotedAt} maxLength={40} disabled={busy}
            autoComplete="off" onChange={(event) => setRateQuotedAt(event.target.value)} />
        </label>
        <label>Actual delivered DZD
          <input value={actualDzdAmount} inputMode="decimal" disabled={busy}
            autoComplete="off" onChange={(event) => setActualDzdAmount(event.target.value)} />
        </label>
        <label>Provider reference (optional)
          <input value={externalReference} maxLength={256} disabled={busy}
            autoComplete="off" onChange={(event) => setExternalReference(event.target.value)} />
        </label>
        <label>Reason
          <textarea value={reason} maxLength={500} disabled={busy}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <label className="confirmation-check">
          <input type="checkbox" checked={confirmed} disabled={busy}
            onChange={(event) => setConfirmed(event.target.checked)} />
          I confirm the external mobile top-up already succeeded and this evidence is irreversible.
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="danger-button" disabled={busy} onClick={submit}>
            {busy ? 'Recording...' : 'Record completed mobile top-up'}
          </button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => close()}>Cancel</button>
        </div>
      </section>
    </div>}
  </>
}
