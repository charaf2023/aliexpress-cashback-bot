import { useRef, useState } from 'react'
import { adminGet, adminSensitivePost, AdminApiError } from './api'

type ReviewAction = 'acknowledge' | 'resolve-external' | 'false-positive'

const descriptions: Record<ReviewAction,{title:string;button:string;confirmation:string}> = {
  acknowledge: {
    title:'Acknowledge conflict',button:'Acknowledge',
    confirmation:'I confirm this records finance review only and makes no customer balance change.',
  },
  'resolve-external': {
    title:'Resolve as external / no app adjustment',button:'Resolve externally',
    confirmation:'I confirm no in-app financial adjustment is required and no customer balance will change.',
  },
  'false-positive':{title:'Mark false positive',button:'False positive',confirmation:'I confirm the evidence was reviewed and this finding is not a real financial inconsistency.'},
}

function ReviewButton({ conflictId, action, disabled, onComplete }: {
  conflictId:number; action:ReviewAction; disabled:boolean; onComplete:(message:string)=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const key=useRef<string|null>(null)
  const [reason,setReason]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const copy=descriptions[action]
  const submit=async()=>{
    const note=reason.trim()
    if(note.length<3||note.length>500||!confirmed){setError('Enter a review note and confirm the statement.');return}
    if(!key.current) key.current=crypto.randomUUID()
    setBusy(true);setError('')
    try{
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      await adminSensitivePost(`/api/admin/actions/financial-reconciliation/${conflictId}/${action}`,
        {idempotencyKey:key.current,reason:note,confirmReview:true},csrf.csrfToken)
      dialog.current?.close();key.current=null;setReason('');setConfirmed(false)
      onComplete(action==='acknowledge'?'Finding acknowledged.':action==='resolve-external'?'Finding resolved after external verification.':'Finding marked false positive with durable history.')
    }catch(caught){
      setError(caught instanceof AdminApiError&&caught.code==='recent_auth_required'
        ?'A fresh Cloudflare Access login is required.'
        :caught instanceof Error?caught.message:'The review action failed safely.')
    }finally{setBusy(false)}
  }
  return <>
    <button type="button" disabled={disabled||busy} onClick={()=>dialog.current?.showModal()}>{copy.button}</button>
    <dialog ref={dialog} onClose={()=>setError('')}>
      <h2>{copy.title}</h2>
      <p>This changes only the internal finance review status.</p>
      <p><strong>NO CUSTOMER BALANCE CHANGE WILL BE PERFORMED.</strong></p>
      <label>Required finance note<textarea value={reason} maxLength={500} disabled={busy} onChange={(event)=>setReason(event.target.value)}/></label>
      <label className="checkbox-row"><input type="checkbox" checked={confirmed} disabled={busy} onChange={(event)=>setConfirmed(event.target.checked)}/>{copy.confirmation}</label>
      {error&&<p role="alert">{error}</p>}
      <div className="detail-actions"><button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>Cancel</button><button type="button" disabled={busy} onClick={submit}>{busy?'Saving...':copy.button}</button></div>
    </dialog>
  </>
}

export function FinancialReconciliationActions({ conflictId, reviewStatus, canReview, onComplete }: {
  conflictId:number;reviewStatus:string;canReview:boolean;onComplete:(message:string)=>void
}) {
  if(!canReview) return null
  return <section className="status-panel block"><h2>Finance review</h2><p>Review status does not alter cashback, funding, reservations, withdrawals, or paid history.</p><div className="detail-actions">
    <ReviewButton conflictId={conflictId} action="acknowledge" disabled={reviewStatus!=='open'} onComplete={onComplete}/>
    <ReviewButton conflictId={conflictId} action="resolve-external" disabled={reviewStatus==='resolved'} onComplete={onComplete}/>
    <ReviewButton conflictId={conflictId} action="false-positive" disabled={reviewStatus==='resolved'} onComplete={onComplete}/>
  </div></section>
}
