import { useEffect, useState } from 'react'
import { adminGet, adminPost } from './api'
import { formatAdminDate } from './presentation'
import { ErrorState, LoadingState, SectionCard, StatusBadge } from './design-system'

interface FeatureControlView {
  featureId:string;enabled:boolean;effectiveEnabled:boolean;masterOverride:boolean;version:number
  effectiveAt:string;disabledUntil:string|null;changedBy:string;changedByRole:string;reason:string
  transitionSource:string;label:string;group:string;description:string
  temporarilyDisabled:boolean;autoReenablePending:boolean
}

interface FeatureControlsResponse { controls:FeatureControlView[];canManage:boolean }

const GROUPS=['Global','Shopping','Account & Auth','Support','Withdrawals','Telegram','AliExpress','Scheduled AliExpress'] as const
type DisableDuration='15m'|'1h'|'6h'|'manual'

export function SystemControlsPanel(){
  const [data,setData]=useState<FeatureControlsResponse|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState<string|null>(null)
  const [message,setMessage]=useState('')
  const [durations,setDurations]=useState<Record<string,DisableDuration>>({})
  const load=()=>adminGet<FeatureControlsResponse>('/api/admin/feature-controls')
    .then((value)=>{setData(value);setError('')})
    .catch(()=>setError('System controls are temporarily unavailable.'))
  useEffect(()=>{void load()},[])

  const change=async(control:FeatureControlView)=>{
    const enabled=!control.enabled
    const verb=enabled?'Enable':'Disable'
    const reason=window.prompt(`${verb} ${control.label}?\n\nReason (3-500 characters):`)?.trim()
    if(!reason||reason.length<3||reason.length>500)return
    const effect=control.featureId==='CUSTOMER_MUTATIONS'
      ? 'Disabling this control puts customer mutations into read-only mode. Customer reads and Admin remain available.'
      : control.description
    if(!window.confirm(`${verb} ${control.label}?\n\n${effect}\n\nExisting business and financial state will remain unchanged.`))return
    setBusy(control.featureId);setMessage('')
    try{
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const result=await adminPost<{warning:string|null}>(
        `/api/admin/actions/feature-controls/${encodeURIComponent(control.featureId)}`,
        {featureId:control.featureId,enabled,expectedVersion:control.version,idempotencyKey:crypto.randomUUID(),reason,confirmed:true,
          disableDuration:enabled?null:(durations[control.featureId]??'manual')},
        csrf.csrfToken,
      )
      setMessage(result.warning==='saved_propagation_verification_pending'
        ? 'Saved; propagation verification pending.'
        : `${control.label} ${enabled?'enabled':'disabled'}.`)
      await load()
    }catch{setMessage('The control could not be changed. Refresh and try again.')}
    finally{setBusy(null)}
  }

  return <section className="system-controls" aria-labelledby="system-controls-title">
    <div className="section-heading"><div><h2 id="system-controls-title">System Controls</h2><p>Runtime circuit breakers deny new actions only. They never edit customer or financial state.</p></div></div>
    {message&&<p className="scope-note" role="status">{message}</p>}
    {error?<SectionCard className="system-control-card"><StatusBadge label="State unavailable" tone="gray"/><ErrorState title="System controls unavailable" message={error}/></SectionCard>:!data?<LoadingState label="Reading system controls."/>:
      GROUPS.map(group=><div className="system-control-group" key={group}><h3>{group}</h3><div className="operations-grid">
        {data.controls.filter(control=>control.group===group).map(control=>{const status=control.masterOverride
          ? {label:'Disabled by read-only mode',tone:'gray' as const}
          : control.autoReenablePending ? {label:'Automatic re-enable pending',tone:'blue' as const}
            : control.effectiveEnabled ? {label:'Operational',tone:'green' as const}
              : control.temporarilyDisabled ? {label:`Temporarily disabled until ${formatAdminDate(control.disabledUntil)}`,tone:'amber' as const}
                : {label:'Disabled until manually restored',tone:'red' as const};return <SectionCard className="operations-card system-control-card" key={control.featureId}>
          <div className="operations-card-heading"><h2>{control.label}</h2><StatusBadge
            label={status.label} tone={status.tone}/></div>
          <p>{control.description}</p>
          <dl><div><dt>Stored state</dt><dd>{control.enabled?'Enabled':'Disabled'}</dd></div><div><dt>Version</dt><dd>{control.version}</dd></div><div><dt>Last changed</dt><dd>{formatAdminDate(control.effectiveAt)}</dd></div><div><dt>Changed by</dt><dd>{control.changedBy} · {control.changedByRole}</dd></div><div><dt>Reason</dt><dd>{control.reason}</dd></div></dl>
          {data.canManage&&<button type="button" className={control.enabled?'danger-button':'secondary-button'} disabled={busy!==null} onClick={()=>void change(control)}>{busy===control.featureId?'Saving…':control.enabled?'Disable':'Enable'}</button>}
          <dl><div><dt>Automatic re-enable</dt><dd>{control.disabledUntil?formatAdminDate(control.disabledUntil):'Manual only'}</dd></div><div><dt>Master override</dt><dd>{control.masterOverride?'Read-only mode':'None'}</dd></div></dl>
          {data.canManage&&!control.enabled&&control.autoReenablePending?<p className="scope-note">The outage has elapsed. Effective state is operational while the durable automatic audit catches up.</p>:null}
          {data.canManage&&control.enabled&&<label className="system-control-duration">Disable for<select value={durations[control.featureId]??'manual'} onChange={(event)=>setDurations(old=>({...old,[control.featureId]:event.target.value as DisableDuration}))}><option value="15m">15 minutes</option><option value="1h">1 hour</option><option value="6h">6 hours</option><option value="manual">Until manually enabled</option></select></label>}
        </SectionCard>})}
      </div></div>)}
  </section>
}
