import { useRef, useState } from 'react'
import { adminGet, adminSensitivePost, AdminApiError } from './api'
import { calculateExpectedDzdPreview } from './MarkMobileAllocationPaid'
import type { WithdrawalAllocationView } from './WithdrawalAllocationsPanel'

export function MarkManualAllocationPaid({ withdrawalId, allocation, canMarkPaid, onRefresh }: {
  withdrawalId: number; allocation: WithdrawalAllocationView; canMarkPaid: boolean;
  onRefresh: (message?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [allocatedUsdConfirmation, setAllocatedUsdConfirmation] = useState('')
  const [rate, setRate] = useState('')
  const [rateSource, setRateSource] = useState('')
  const [rateQuotedAt, setRateQuotedAt] = useState('')
  const [actualAmount, setActualAmount] = useState('')
  const [externalReference, setExternalReference] = useState('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keyRef = useRef<string | null>(null)
  const signatureRef = useRef<string | null>(null)
  if (!canMarkPaid || !allocation.markPaidManualEligible) return null
  const dzd = allocation.payoutCurrency === 'DZD'
  const expected = dzd ? calculateExpectedDzdPreview(allocation.amountUsd, rate.trim()) : allocation.amountUsd
  const close = () => {
    setOpen(false);setAllocatedUsdConfirmation('');setRate('');setRateSource('');setRateQuotedAt('')
    setActualAmount('');setExternalReference('');setReason('');setConfirmed(false);setError('')
    keyRef.current=null;signatureRef.current=null
  }
  const submit = async () => {
    if (!confirmed) { setError('Confirm that the external payment has already succeeded.'); return }
    const body = {
      allocatedUsdConfirmation: allocatedUsdConfirmation.trim(), actualAmount: actualAmount.trim(),
      payoutCurrency: allocation.payoutCurrency,
      usdToDzdRate: dzd ? rate.trim() : null, rateSource: dzd ? rateSource.trim() : null,
      rateQuotedAt: dzd ? rateQuotedAt.trim() : null,
      externalReference: externalReference.trim(), reason: reason.trim(), confirmedExternalPayment: true,
    }
    if (!expected || body.allocatedUsdConfirmation !== allocation.amountUsd
      || body.actualAmount !== expected || body.externalReference.length < 1 || body.reason.length < 3) {
      setError('Confirm the exact USD allocation, calculated payout amount, external reference and reason.'); return
    }
    const signature=JSON.stringify(body)
    if (!keyRef.current || signatureRef.current!==signature) {
      keyRef.current=crypto.randomUUID();signatureRef.current=signature
    }
    setBusy(true);setError('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const result=await adminSensitivePost<{status:string}>(
        `/api/admin/actions/withdrawals/${withdrawalId}/allocations/${allocation.id}/mark-paid-manual`,
        {...body,idempotencyKey:keyRef.current},csrf.csrfToken)
      close()
      onRefresh(result.status==='duplicate'?'Manual payout was already recorded; current state reloaded.':
        'Manual payout evidence recorded. Finalize the parent withdrawal only when all allocations are paid.')
    } catch(caught) {
      setError(caught instanceof Error?caught.message:'Manual payout could not be recorded.')
      if (caught instanceof AdminApiError && caught.status===409) onRefresh('Allocation changed; current state reloaded.')
    } finally {setBusy(false)}
  }
  return <>
    <button type="button" className="danger-button" onClick={() => {setRateQuotedAt(new Date().toISOString());setOpen(true)}}>Mark manual payout paid</button>
    {open && <div className="dialog-backdrop" role="presentation"><section className="confirmation-dialog sensitive-dialog" role="dialog" aria-modal="true" aria-labelledby={`manual-paid-${allocation.id}`}>
      <h3 id={`manual-paid-${allocation.id}`}>Record completed external payment</h3>
      <p className="form-error"><strong>This action does not send money.</strong> Reveal and verify the destination, perform the payment externally, then record evidence here.</p>
      <dl><div><dt>Method</dt><dd>{allocation.methodDisplayName}</dd></div>
        <div><dt>Allocated USD</dt><dd>{allocation.amountUsd}</dd></div>
        <div><dt>Currency</dt><dd>{allocation.payoutCurrency}</dd></div>
        <div><dt>Expected payout</dt><dd>{expected ?? 'Enter a valid rate'}</dd></div></dl>
      <label>Confirm allocated USD<input inputMode="decimal" value={allocatedUsdConfirmation} disabled={busy} onChange={event=>setAllocatedUsdConfirmation(event.target.value)}/></label>
      {dzd && <><label>DZD per 1 USD exchange rate<input inputMode="decimal" value={rate} disabled={busy} onChange={event=>setRate(event.target.value)}/></label>
        <label>Rate source<input maxLength={100} value={rateSource} disabled={busy} onChange={event=>setRateSource(event.target.value)}/></label>
        <label>Rate quotation timestamp (ISO 8601 with timezone)<input maxLength={40} value={rateQuotedAt} disabled={busy} onChange={event=>setRateQuotedAt(event.target.value)}/></label></>}
      <label>Actual amount paid in {allocation.payoutCurrency}<input inputMode="decimal" value={actualAmount} disabled={busy} onChange={event=>setActualAmount(event.target.value)}/></label>
      <label>External payment reference<input maxLength={256} value={externalReference} disabled={busy} onChange={event=>setExternalReference(event.target.value)}/></label>
      <label>Reason<textarea maxLength={500} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
      <label className="confirmation-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>I confirm the external payment already succeeded and this evidence is irreversible.</label>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="danger-button" disabled={busy} onClick={()=>void submit()}>{busy?'Recording...':'Record completed payment'}</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button></div>
    </section></div>}
  </>
}
