import { useEffect, useRef, useState } from 'react'
import { adminGet, adminPost, AdminApiError } from './api'
import { formatAdminDate, formatAdminUsd } from './presentation'
import { LoadingState, PageHeader, StatusBadge } from './design-system'
import { defaultMethodPresentation, type MethodPresentation, type SupportedProcessor } from '../../src/withdrawals/method-presentation'

interface MethodRow { id:number;code:string;displayName:string;enabled:boolean;payoutCurrency:string;displayOrder:number;minimumAllocationUsd:string;maximumAllocationUsd:string|null;destinationType:string;customerInstructions:string;adminInstructions:string;customerPresentation:MethodPresentation|null;createdAt:string;updatedAt:string }
interface MethodData { methods:MethodRow[];canManage:boolean;audit:Array<{occurredAt:string;actor:string;actorRole:string;actionType:string;reason:string;outcome:string;targetReference:string}> }
type Draft=Omit<MethodRow,'id'|'enabled'|'createdAt'|'updatedAt'|'customerPresentation'>
const empty:Draft={code:'',displayName:'',payoutCurrency:'USD',displayOrder:100,minimumAllocationUsd:'0.01',maximumAllocationUsd:null,destinationType:'account_identifier',customerInstructions:'Provide the required payout identifier.',adminInstructions:'Verify the payout identifier before any future payment.'}
const methodDraft=(method:MethodRow):Draft=>({code:method.code,displayName:method.displayName,payoutCurrency:method.payoutCurrency,displayOrder:method.displayOrder,minimumAllocationUsd:method.minimumAllocationUsd,maximumAllocationUsd:method.maximumAllocationUsd,destinationType:method.destinationType,customerInstructions:method.customerInstructions,adminInstructions:method.adminInstructions})
const uniqueKey=()=>`method-${crypto.randomUUID()}`

export function WithdrawalMethodsPage(){
  const [data,setData]=useState<MethodData|null>(null);const [notice,setNotice]=useState('');const [editing,setEditing]=useState<MethodRow|null>(null);const [presenting,setPresenting]=useState<MethodRow|null>(null);const [creating,setCreating]=useState(false);const [refresh,setRefresh]=useState(0)
  useEffect(()=>{let active=true;adminGet<MethodData>('/api/admin/withdrawal-methods').then(value=>active&&setData(value)).catch((error:Error)=>active&&setNotice(error.message));return()=>{active=false}},[refresh])
  const done=(message:string)=>{setEditing(null);setPresenting(null);setCreating(false);setNotice(message);setRefresh(value=>value+1)}
  return <><PageHeader eyebrow="Finance configuration" title="Withdrawal methods" description="Methods are disabled rather than deleted so historical allocations retain their meaning."/>
    {notice&&<section className="notice" role="status">{notice}</section>}{!data?<LoadingState label="Reading payment method configuration."/>:<>{data.canManage&&<button className="primary-button" type="button" onClick={()=>setCreating(true)}>Add payment method</button>}<div className="table-shell"><table><thead><tr><th>Method</th><th>Status</th><th>Currency</th><th>Minimum</th><th>Maximum</th><th>Order</th><th>Destination type</th><th>Updated</th><th>Controls</th></tr></thead><tbody>{data.methods.map(method=><tr key={method.id}><td><strong>{method.displayName}</strong><br/><small>{method.code}</small></td><td><StatusBadge label={method.enabled?'Enabled':'Disabled'} tone={method.enabled?'green':'gray'}/></td><td>{method.payoutCurrency}</td><td>{formatAdminUsd(method.minimumAllocationUsd)}</td><td>{method.maximumAllocationUsd?formatAdminUsd(method.maximumAllocationUsd):'No maximum'}</td><td>{method.displayOrder}</td><td>{method.destinationType}</td><td>{formatAdminDate(method.updatedAt)}</td><td>{data.canManage?<div className="detail-actions"><button className="secondary-button" onClick={()=>setEditing(method)}>Edit</button><MethodToggle method={method} onDone={done}/></div>:'Read only'}</td></tr>)}</tbody></table></div>
      <section className="status-panel block"><h2>Customer presentation</h2><p>Processor destination keys and required fields are fixed. Localized copy and field order may be edited.</p>{data.methods.map(method=><div className="detail-actions" key={method.id}><strong>{method.displayName}</strong>{method.destinationType==='usdt_wallet'||method.destinationType==='mobile_topup'?<><span>Supported processor: {method.destinationType}</span>{data.canManage&&<button type="button" onClick={()=>setPresenting(method)}>Edit AR / EN / FR form</button>}</>:<span>Processor not implemented — cannot be enabled</span>}</div>)}</section>
      <section className="status-panel block"><h2>Configuration history</h2>{data.audit.length===0?<p>No web-admin changes recorded.</p>:<div className="table-shell"><table><thead><tr><th>Time</th><th>Action</th><th>Actor</th><th>Role</th><th>Reason</th><th>Outcome</th></tr></thead><tbody>{data.audit.map(row=><tr key={row.actionType+row.occurredAt+row.targetReference}><td>{formatAdminDate(row.occurredAt)}</td><td>{row.actionType}</td><td>{row.actor}</td><td>{row.actorRole}</td><td>{row.reason}</td><td>{row.outcome}</td></tr>)}</tbody></table></div>}</section></>}
    {(creating||editing)&&<MethodEditor initial={editing?methodDraft(editing):empty} methodId={editing?.id??null} onCancel={()=>{setCreating(false);setEditing(null)}} onDone={done}/>} {presenting&&<PresentationEditor method={presenting} onCancel={()=>setPresenting(null)} onDone={done}/>}</>
}

function MethodToggle({method,onDone}:{method:MethodRow;onDone:(message:string)=>void}){
  const [busy,setBusy]=useState(false)
  const run=async()=>{if(!window.confirm(`${method.enabled?'Disable':'Enable'} this method for future customer selections? Existing allocation snapshots and payouts will remain unchanged.`))return;const reason=window.prompt(`${method.enabled?'Disable':'Enable'} ${method.displayName}. Enter a reason:`)?.trim();if(!reason||reason.length<3)return;setBusy(true);try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');await adminPost(`/api/admin/actions/withdrawal-methods/${method.id}/${method.enabled?'disable':'enable'}`,{idempotencyKey:uniqueKey(),reason},csrf.csrfToken);onDone(`${method.displayName} ${method.enabled?'disabled':'enabled'}.`)}catch(error){onDone(error instanceof Error?error.message:'Action unavailable.')}finally{setBusy(false)}}
  return <button type="button" className={method.enabled?'danger-button':''} disabled={busy} onClick={run}>{busy?'Saving...':method.enabled?'Disable':'Enable'}</button>
}

function PresentationEditor({method,onCancel,onDone}:{method:MethodRow;onCancel:()=>void;onDone:(message:string)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [draft,setDraft]=useState<MethodPresentation>(()=>method.customerPresentation ?? defaultMethodPresentation(method.destinationType as SupportedProcessor,method.displayName,method.customerInstructions))
  const [reason,setReason]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>dialog.current?.showModal(),[])
  const locales=['ar','en','fr'] as const
  const setMethodCopy=(part:'name'|'instructions',locale:typeof locales[number],value:string)=>setDraft(current=>({...current,[part]:{...current[part],[locale]:value}}))
  const setFieldCopy=(key:string,part:'label'|'help',locale:typeof locales[number],value:string)=>setDraft(current=>({...current,fields:current.fields.map(field=>field.key===key?{...field,[part]:{...field[part],[locale]:value}}:field)}))
  const move=(key:string)=>setDraft(current=>{
    const selected=current.fields.find(field=>field.key===key)
    const other=current.fields.find(field=>field.key!==key)
    if(!selected||!other)return current
    return {...current,fields:current.fields.map(field=>field.key===key?{...field,order:other.order}:{...field,order:selected.order})}
  })
  const save=async()=>{
    if(reason.trim().length<3){setError('A reason of at least 3 characters is required.');return}
    setBusy(true);setError('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      await adminPost(`/api/admin/actions/withdrawal-methods/${method.id}/presentation`,{presentation:draft,idempotencyKey:uniqueKey(),reason:reason.trim()},csrf.csrfToken)
      dialog.current?.close();onDone('Localized customer form saved.')
    } catch(caught){setError(caught instanceof Error?caught.message:'Action unavailable.')} finally{setBusy(false)}
  }
  return <dialog ref={dialog} className="action-dialog" onClose={onCancel} onCancel={event=>{if(busy)event.preventDefault()}}>
    <h2>Customer form: {method.displayName}</h2><p>Processor: {method.destinationType}. Machine keys and required fields cannot be changed.</p>
    {locales.map(locale=><fieldset key={locale}><legend>{locale.toUpperCase()} method copy</legend><label>Name<input maxLength={80} value={draft.name[locale]} onChange={event=>setMethodCopy('name',locale,event.target.value)}/></label><label>Customer instructions<textarea maxLength={500} value={draft.instructions[locale]} onChange={event=>setMethodCopy('instructions',locale,event.target.value)}/></label></fieldset>)}
    {[...draft.fields].sort((a,b)=>a.order-b.order).map(field=><fieldset key={field.key}><legend>{field.key} (required)</legend><button type="button" onClick={()=>move(field.key)}>Swap field order</button>{locales.map(locale=><div key={locale}><label>{locale.toUpperCase()} label<input maxLength={80} value={field.label[locale]} onChange={event=>setFieldCopy(field.key,'label',locale,event.target.value)}/></label><label>{locale.toUpperCase()} placeholder/help<input maxLength={256} value={field.help[locale]} onChange={event=>setFieldCopy(field.key,'help',locale,event.target.value)}/></label></div>)}</fieldset>)}
    <label>Reason for change<textarea maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>{error&&<p role="alert">{error}</p>}
    <div className="detail-actions"><button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>Cancel</button><button type="button" disabled={busy||reason.trim().length<3} onClick={save}>Save localized form</button></div>
  </dialog>
}

function MethodEditor({initial,methodId,onCancel,onDone}:{initial:Draft;methodId:number|null;onCancel:()=>void;onDone:(message:string)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);const [draft,setDraft]=useState(initial);const [reason,setReason]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [confirmed,setConfirmed]=useState(false)
  useEffect(()=>dialog.current?.showModal(),[])
  const field=(key:keyof Draft,value:string|number|null)=>setDraft(current=>({...current,[key]:value}))
  const submit=async()=>{if(reason.trim().length<3){setError('A reason of at least 3 characters is required.');return}setBusy(true);setError('');try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');const path=methodId?`/api/admin/actions/withdrawal-methods/${methodId}/update`:'/api/admin/actions/withdrawal-methods/create';await adminPost(path,{...draft,idempotencyKey:uniqueKey(),reason:reason.trim()},csrf.csrfToken);dialog.current?.close();onDone(methodId?'Payment method updated.':'Payment method created disabled. Review it before enabling.')}catch(caught){setError(caught instanceof AdminApiError?caught.message:'Action unavailable.')}finally{setBusy(false)}}
  return <dialog ref={dialog} className="action-dialog" onCancel={event=>{if(busy)event.preventDefault();else onCancel()}} onClose={onCancel}><h2>{methodId?'Edit':'Add'} withdrawal method</h2>
    <label>Stable code<input value={draft.code} disabled={methodId!==null||busy} onChange={e=>field('code',e.target.value)}/></label><label>Display name<input value={draft.displayName} disabled={busy} onChange={e=>field('displayName',e.target.value)}/></label><label>Payout currency<input value={draft.payoutCurrency} disabled={busy} onChange={e=>field('payoutCurrency',e.target.value.toUpperCase())}/></label><label>Display order<input type="number" value={draft.displayOrder} disabled={busy} onChange={e=>field('displayOrder',Number(e.target.value))}/></label><label>Minimum allocation (USD)<input inputMode="decimal" value={draft.minimumAllocationUsd} disabled={busy} onChange={e=>field('minimumAllocationUsd',e.target.value)}/></label><label>Maximum allocation (USD, blank means none)<input inputMode="decimal" value={draft.maximumAllocationUsd??''} disabled={busy} onChange={e=>field('maximumAllocationUsd',e.target.value||null)}/></label><label>Destination type<select value={draft.destinationType} disabled={methodId!==null||busy} onChange={e=>field('destinationType',e.target.value)}><option value="usdt_wallet">USDT wallet</option><option value="mobile_topup">Mobile top-up</option><option value="account_identifier">Future account identifier (cannot be enabled yet)</option></select></label><label>Customer instructions<textarea value={draft.customerInstructions} disabled={busy} onChange={e=>field('customerInstructions',e.target.value)}/></label><label>Admin instructions<textarea value={draft.adminInstructions} disabled={busy} onChange={e=>field('adminInstructions',e.target.value)}/></label><label>Required change reason<textarea value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} maxLength={500}/></label><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I confirm this change affects future selections only; existing allocation snapshots and payout evidence remain unchanged.</label>{error&&<p role="alert">{error}</p>}<div className="detail-actions"><button disabled={busy} onClick={()=>dialog.current?.close()}>Cancel</button><button disabled={busy||!confirmed||reason.trim().length<3} onClick={submit}>{busy?'Saving...':'Save configuration'}</button></div></dialog>
}
