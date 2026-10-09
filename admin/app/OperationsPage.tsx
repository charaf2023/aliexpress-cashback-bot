import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { adminGet } from './api'
import { formatAdminDate } from './presentation'
import { ErrorState, LoadingState, PageHeader, SectionCard, StatusBadge } from './design-system'
import { AliExpressSyncAction } from './AliExpressSyncAction'
import { SystemControlsPanel } from './SystemControlsPanel'

type Level='healthy'|'warning'|'critical'|'unknown'
interface OperationsData {
  canSync:boolean
  generatedAt:string; health:Record<string,Level>
  jobs:Array<{jobType:string;status:Level;lastRunAt:string|null;lastSuccessAt:string|null;lastRunStatus:string;durationMs:number|null;errorCategory:string|null;resultCounts:{ordersFetched:number;ordersUpserted:number;cashbackCreated:number;cashbackSettled:number;cashbackCancelled:number;cashbackReversed:number}|null}>
  facts:{recentJobFailures:number;overlappingRuns24h:number;providerStaleOrders:number;ordersNeedingReview:number;manuallyResyncedOrders24h:number;notifications:{pending:number;sending:number;failed:number;unacknowledgedFailed:number;oldestUnresolvedAt:string|null};funding:{eligibleItems:number;staleDrafts:number;blockedDrafts:number;oldestWaitingAt:string|null};withdrawals:{requested:number;processing:number;oldestRequestedAt:string|null;oldestProcessingAt:string|null;failedEffectiveAllocations:number;activeReplacementRequests:number};conflicts:{open:number;acknowledged:number;oldestOpenAt:string|null;recent:number}}
  thresholds:Record<string,number>;notes:Record<string,string>
}

const date=(value:string|null)=>value?formatAdminDate(value):'—'
const label=(value:string)=>value.replaceAll('_',' ')

export function OperationsPage(){
  const [state,setState]=useState<{data?:OperationsData;error?:string;loading:boolean}>({loading:true})
  const [actionMessage,setActionMessage]=useState('')
  useEffect(()=>{let active=true;adminGet<OperationsData>('/api/admin/operations').then(data=>active&&setState({data,loading:false})).catch(()=>active&&setState({error:'Operations data is temporarily unavailable.',loading:false}));return()=>{active=false}},[])
  if(state.loading)return <><PageHeader title="Operations" description="Advisory production health and protected worker activity."/><LoadingState label="Reading operational health."/></>
  if(state.error||!state.data)return <><PageHeader title="Operations" description="Advisory production health and protected worker activity."/><ErrorState title="Operations unavailable" message={state.error??'Operational health could not be loaded.'}/></>
  const data=state.data
  const cards=[
    {key:'orders',title:'Orders',href:'/orders',lines:[`${data.facts.providerStaleOrders} stale provider syncs`,`${data.facts.ordersNeedingReview} financial reviews required`,`${data.facts.manuallyResyncedOrders24h} manually re-checked in 24 hours`] },
    {key:'notifications',title:'Notifications',href:'/notifications',lines:[`${data.facts.notifications.pending} pending · ${data.facts.notifications.sending} sending`,`${data.facts.notifications.failed} failed (${data.facts.notifications.unacknowledgedFailed} unacknowledged) · oldest unresolved ${date(data.facts.notifications.oldestUnresolvedAt)}`] },
    {key:'funding',title:'Funding',href:'/funding',lines:[`${data.facts.funding.eligibleItems} eligible items waiting`,`${data.facts.funding.staleDrafts} stale drafts · ${data.facts.funding.blockedDrafts} blocked drafts`,`Oldest waiting ${date(data.facts.funding.oldestWaitingAt)}`] },
    {key:'withdrawals',title:'Withdrawals',href:'/withdrawals',lines:[`${data.facts.withdrawals.requested} requested · oldest ${date(data.facts.withdrawals.oldestRequestedAt)}`,`${data.facts.withdrawals.processing} processing · oldest ${date(data.facts.withdrawals.oldestProcessingAt)}`,`${data.facts.withdrawals.failedEffectiveAllocations} failed effective allocations · ${data.facts.withdrawals.activeReplacementRequests} active replacements`,'Open a withdrawal for authoritative finalization readiness and blockers.'] },
    {key:'reconciliation',title:'Financial reconciliation',href:'/financial-reconciliation',lines:[`${data.facts.conflicts.open} open · ${data.facts.conflicts.acknowledged} acknowledged`,`Oldest open ${date(data.facts.conflicts.oldestOpenAt)}`,`${data.facts.conflicts.recent} detected in last 24 hours`] },
    {key:'scheduledJobs',title:'Scheduled jobs',href:'/orders',lines:[`${data.facts.recentJobFailures} failed runs in the last hour · ${data.facts.overlappingRuns24h} same-type overlaps in 24 hours`,...data.jobs.map(job=>`${label(job.jobType)}: last ${job.lastRunStatus} ${date(job.lastRunAt)} · success ${date(job.lastSuccessAt)}${job.durationMs===null?'':` · ${job.durationMs} ms`}${job.resultCounts?` · orders ${job.resultCounts.ordersFetched}/${job.resultCounts.ordersUpserted}; cashback ${job.resultCounts.cashbackCreated}/${job.resultCounts.cashbackSettled}/${job.resultCounts.cashbackCancelled}/${job.resultCounts.cashbackReversed}`:''}${job.errorCategory?` · ${job.errorCategory}`:''}`)] },
    {key:'database',title:'Database',href:'/operations',lines:['Healthy: protected aggregate reads completed.','Database errors return a safe unavailable response.'] },
    {key:'adminWorker',title:'Admin Worker',href:'/operations',lines:['Healthy: this authenticated request completed.','Runtime errors and request volume are in Cloudflare Workers Logs.'] },
    {key:'botWorker',title:'Bot / scheduled Worker',href:'/operations',lines:['Not probed from Admin.','Check /health, cron failures, and runtime errors in Workers Logs.'] },
  ]
  return <>
    <PageHeader title="Operations" description="Advisory production health and guarded operational controls."/>
    <AliExpressSyncAction canSync={data.canSync} onComplete={setActionMessage}/>
    {actionMessage&&<p role="status" className="scope-note">{actionMessage}</p>}
    <SystemControlsPanel/>
    <div className="operations-grid">{cards.map(card=><SectionCard className="operations-card" key={card.key}>
      <div className="operations-card-heading"><h2>{card.title}</h2><StatusBadge label={data.health[card.key]??'unknown'} tone={data.health[card.key]==='healthy'?'green':data.health[card.key]==='warning'?'amber':data.health[card.key]==='critical'?'red':'gray'}/></div>
      {card.lines.map(line=><p key={line}>{line}</p>)}{card.key!=='database'&&card.key!=='adminWorker'&&card.key!=='botWorker'&&<Link to={card.href}>Open {card.title}</Link>}
    </SectionCard>)}</div>
    <p className="scope-note">Advisory thresholds: discovery max age {data.thresholds.discoveryMaxMinutes} minutes; lifecycle {data.thresholds.lifecycleMaxHours} hours; invalid reconciliation {data.thresholds.invalidMaxHours} hours; stale funding draft {data.thresholds.fundingStaleDraftDays} days; processing withdrawal warning {data.thresholds.withdrawalWarningHours} hours and critical {data.thresholds.withdrawalCriticalHours} hours; open conflict review threshold {data.thresholds.conflictWarningHours} hours. {data.notes.noAutomation}</p>
    <p className="scope-note">Snapshot {date(data.generatedAt)}. Neon usage and Cloudflare request/CPU/cron metrics are reviewed in provider dashboards; no billing credentials or account API tokens are used.</p>
  </>
}
