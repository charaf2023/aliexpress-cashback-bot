import { useEffect, useState } from 'react'
import { adminGet, adminPost, AdminApiError } from './api'
import { formatAdminDate, formatAdminUsd } from './presentation'

interface SettingVersion {
  versionId:number;code:string;value:string;rawValue:string|number;effectiveFrom:string;effectiveTo:string|null
  changedBy:string;reason:string
}
interface SettingsResponse {
  targetMarket:string;settings:SettingVersion[];history:SettingVersion[];canManage:boolean
}

const uniqueKey=()=>`business-setting-${crypto.randomUUID()}`

export function BusinessSettingsPanel(){
  const [data,setData]=useState<SettingsResponse|null>(null)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{let active=true;adminGet<SettingsResponse>('/api/admin/settings').then(value=>active&&setData(value)).catch((caught:Error)=>active&&setError(caught.message));return()=>{active=false}},[refresh])
  if(error)return <section className="notice error"><strong>Settings unavailable</strong><p>{error}</p></section>
  if(!data)return <section className="empty-panel"><h2>Loading settings</h2></section>
  const minimum=data.settings.find(row=>row.code==='minimum_withdrawal_usd')
  const share=data.settings.find(row=>row.code==='customer_share_bps')
  return <section className="business-settings">
    {notice&&<section className="notice" role="status">{notice}</section>}
    <PageSetting title="Minimum withdrawal" description="USD minimum required to request withdrawal. Eligible customers still withdraw their full available balance; partial withdrawals are not enabled." setting={minimum} editable={data.canManage} displayValue={value=>formatAdminUsd(value)} endpoint="minimum-withdrawal" onSaved={message=>{setNotice(message);setRefresh(v=>v+1)}}/>
    <PageSetting title="Customer cashback share" description="Share of eligible AliExpress commission used for future cashback settlement. Existing cashback items keep their frozen basis-point snapshot." setting={share} editable={data.canManage} displayValue={value=>`${value}%`} endpoint="customer-share" onSaved={message=>{setNotice(message);setRefresh(v=>v+1)}}/>
    <section className="status-panel block"><h2>Configuration context</h2><p>Target market: {data.targetMarket}. Target market, provider polling windows, retry ceilings, resync cooldowns, authentication controls, and structural allocation limits are not editable here.</p></section>
  </section>
}

export function PageSetting({title,description,setting,editable,displayValue,endpoint,onSaved}:{title:string;description:string;setting?:SettingVersion;editable:boolean;displayValue:(value:string)=>string;endpoint:string;onSaved:(message:string)=>void}){
  const [open,setOpen]=useState(false)
  if(!setting)return <section className="notice error">Required setting is unavailable. Changes are disabled.</section>
  return <section className="status-panel block business-setting-card">
    <div className="business-setting-heading"><div><h2>{title}</h2><p>{description}</p></div>{editable&&<button type="button" onClick={()=>setOpen(true)}>Change</button>}</div>
    <dl><div><dt>Current</dt><dd>{displayValue(setting.value)}{setting.code==='customer_share_bps'&&<small className="setting-basis-points">{setting.rawValue} bps</small>}</dd></div><div><dt>Effective since</dt><dd>{formatAdminDate(setting.effectiveFrom)}</dd></div><div><dt>Version</dt><dd>{setting.versionId}</dd></div><div><dt>Last changed by</dt><dd>{setting.changedBy}</dd></div><div><dt>Reason</dt><dd>{setting.reason}</dd></div></dl>
    <details><summary>Version history</summary><ol>{/* Filled by the parent-provided current setting only; complete history is fetched below. */}<SettingHistory code={setting.code}/></ol></details>
    {open&&<SettingDialog title={title} setting={setting} displayValue={displayValue} endpoint={endpoint} close={()=>setOpen(false)} onSaved={onSaved}/>}
  </section>
}

function SettingHistory({code}:{code:string}){
  const [history,setHistory]=useState<SettingVersion[]>([])
  useEffect(()=>{let active=true;adminGet<SettingsResponse>('/api/admin/settings').then(value=>active&&setHistory(value.history.filter(row=>row.code===code))).catch(()=>{});return()=>{active=false}},[code])
  return <>{history.map(row=><li key={row.versionId}><strong>{row.value}</strong> · {formatAdminDate(row.effectiveFrom)}{row.effectiveTo?` – ${formatAdminDate(row.effectiveTo)}`:' · current'} · {row.changedBy} · {row.reason}</li>)}</>
}

function SettingDialog({title,setting,displayValue,endpoint,close,onSaved}:{title:string;setting:SettingVersion;displayValue:(value:string)=>string;endpoint:string;close:()=>void;onSaved:(message:string)=>void}){
  const [value,setValue]=useState(endpoint==='customer-share'?String(setting.rawValue):setting.value)
  const [reason,setReason]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const submit=async()=>{
    if(!confirmed||reason.trim().length<3){setError('Confirm future-only impact and provide a reason.');return}
    let parsedValue:string|number=value
    if(endpoint==='customer-share'){
      if(!/^\d+$/.test(value)||Number(value)<1||Number(value)>10000){setError('Enter basis points from 1 to 10000.');return}
      parsedValue=Number(value)
    }else if(!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(value)||!/[1-9]/.test(value)){setError('Enter a positive exact USD amount with at most six decimals.');return}
    setBusy(true);setError('')
    try{
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      await adminPost(`/api/admin/actions/settings/${endpoint}`,{value:parsedValue,expectedVersionId:setting.versionId,idempotencyKey:uniqueKey(),reason:reason.trim(),confirmFutureOnly:true},csrf.csrfToken)
      close();onSaved(`${title} updated. The new version applies to future operations only.`)
    }catch(caught){setError(caught instanceof AdminApiError?caught.message:'Setting update failed.')}finally{setBusy(false)}
  }
  return <div className="dialog-backdrop"><section className="confirmation-dialog" role="dialog" aria-modal="true" aria-label={`Change ${title}`}>
    <h3>Change {title}</h3><p>Current: <strong>{displayValue(setting.value)}</strong></p>
    <label>{endpoint==='customer-share'?'New value (basis points)':'New minimum (USD)'}<input inputMode={endpoint==='customer-share'?'numeric':'decimal'} value={value} disabled={busy} onChange={event=>setValue(event.target.value)}/></label>
    <p>New value: <strong>{endpoint==='customer-share'?`${value} bps`:value?displayValue(value):'—'}</strong></p>
    <label>Mandatory reason<textarea value={reason} maxLength={500} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
    <label className="confirmation-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/> I confirm this affects future eligibility/calculations only and does not recalculate historical records.</label>
    {error&&<p role="alert" className="form-error">{error}</p>}
    <div className="dialog-actions"><button className="primary-button" disabled={busy||!confirmed||reason.trim().length<3} onClick={submit}>{busy?'Saving…':'Save new version'}</button><button className="secondary-button" disabled={busy} onClick={close}>Cancel</button></div>
  </section></div>
}
