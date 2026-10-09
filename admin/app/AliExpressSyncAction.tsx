import { useRef, useState } from 'react'
import { AdminApiError, adminGet, adminSensitivePost } from './api'

interface SyncResponse {
  status: 'completed'
  counts: {
    ordersFetched:number; ordersUpserted:number; cashbackCreated:number
    cashbackSettled:number; cashbackCancelled:number; cashbackReversed:number
  }
}

export function AliExpressSyncAction({ canSync, onComplete }: {
  canSync:boolean
  onComplete:(message:string)=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const key=useRef<string | undefined>(undefined)
  const [reason,setReason]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  if(!canSync)return null
  const submit=async()=>{
    const normalized=reason.trim()
    if(normalized.length<3||normalized.length>500||!confirmed){setError('Enter a reason, confirm the action, and try again.');return}
    key.current??=crypto.randomUUID()
    setBusy(true);setError('')
    try{
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const result=await adminSensitivePost<SyncResponse>('/api/admin/actions/provider/sync',{
        idempotencyKey:key.current,reason:normalized,confirmSync:true,
      },csrf.csrfToken)
      dialog.current?.close()
      onComplete(`AliExpress synchronization completed: ${result.counts.ordersFetched} rows fetched and ${result.counts.ordersUpserted} updated.`)
      setReason('');setConfirmed(false);key.current=undefined
    }catch(caught){
      setError(caught instanceof AdminApiError&&caught.code==='already_running'
        ? 'Synchronization is already running.'
        : caught instanceof Error?caught.message:'Synchronization failed safely.')
    }finally{setBusy(false)}
  }
  return <section className="status-panel block">
    <h2>Sync AliExpress now</h2>
    <p>Runs the same bounded payment, lifecycle, and invalid-order synchronization used by the scheduled jobs.</p>
    <p>It does not manually create cashback or override protected financial states.</p>
    <button type="button" disabled={busy} onClick={()=>dialog.current?.showModal()}>Sync AliExpress now</button>
    <dialog ref={dialog} onClose={()=>setError('')}>
      <h2>Sync AliExpress now</h2>
      <label>Required admin reason<textarea value={reason} maxLength={500} disabled={busy} onChange={(event)=>setReason(event.target.value)}/></label>
      <label className="checkbox-row"><input type="checkbox" checked={confirmed} disabled={busy} onChange={(event)=>setConfirmed(event.target.checked)}/>
        I confirm this will query AliExpress and reconcile current provider-backed order states. It will not manually create cashback or override financial states.
      </label>
      {error&&<p role="alert">{error}</p>}
      <div className="detail-actions"><button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>Cancel</button><button type="button" disabled={busy} onClick={submit}>{busy?'Synchronizing...':'Confirm synchronization'}</button></div>
    </dialog>
  </section>
}
