import { operationalAgeHours, type OperationsFacts } from './operations-health'
import { EXCEPTION_THRESHOLDS } from './exception-thresholds'

export type SystemHealthStatus = 'operational' | 'degraded' | 'incident' | 'disabled' | 'unknown'
export type SystemHealthGroup = 'Core' | 'Integrations' | 'Operations'

export interface RuntimeHealthSnapshot {
  generatedAt:string
  featureControls:{source:string;unavailable:boolean;disabledCount:number;pendingExpiryCount:number}
  emergencyOverrides:Array<{name:string;enabled:boolean;valid:boolean}>
  provider:{available:boolean;rateLimits:number;exhaustedRetries:number;rejectedOverload:number}|null
  supportDelivery:{pending:number;sending:number;failed:number;manualReview:number;oldestUnresolvedAt:string|null}|null
}

export interface SystemHealthComponent {
  id:string
  label:string
  group:SystemHealthGroup
  status:SystemHealthStatus
  reason:string
  evidenceAt:string|null
  action:string
}

function override(runtime:RuntimeHealthSnapshot|null,name:string):{enabled:boolean;valid:boolean}|null {
  return runtime?.emergencyOverrides.find((item)=>item.name===name)??null
}

function scheduledStatus(job:OperationsFacts['jobs'][number]|undefined,recentFailures:number,now:number):SystemHealthStatus {
  if(!job)return 'unknown'
  if(job.status==='skipped_disabled')return 'disabled'
  const age=operationalAgeHours(job.lastSuccessAt,now)
  const maximumHours=(EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds[job.jobType as keyof typeof EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds]??0)/3_600
  if(recentFailures>=EXCEPTION_THRESHOLDS.repeatedJobFailureCount)return 'incident'
  if(job.status==='failed')return age===null||age>maximumHours?'incident':'degraded'
  if(job.status==='lease_busy')return age===null||age>maximumHours?'degraded':'operational'
  if(age===null)return 'unknown'
  if(age>maximumHours)return 'incident'
  if(age>maximumHours*0.75||recentFailures>0)return 'degraded'
  return 'operational'
}

function scheduledReason(job:OperationsFacts['jobs'][number]|undefined,status:SystemHealthStatus):string {
  if(!job)return 'No scheduled-run evidence has been recorded.'
  if(status==='disabled')return 'Latest trigger was intentionally skipped by its runtime control.'
  if(job.status==='lease_busy')return 'Latest trigger found the shared synchronization lease busy; this is not a provider failure.'
  if(job.status==='failed')return `Latest recorded run failed (${job.errorCategory??'safe category unavailable'}).`
  return 'Latest expected run completed with sufficiently recent success evidence.'
}

export function deriveSystemHealth(
  facts:OperationsFacts,
  runtime:RuntimeHealthSnapshot|null,
  now=Date.now(),
):SystemHealthComponent[]{
  const generatedAt=new Date(now).toISOString()
  const latest=new Map(facts.jobs.map((job)=>[job.jobType,job]))
  const scheduled=(['payment_discovery','lifecycle','invalid'] as const).map((jobType)=>{
    const job=latest.get(jobType)
    const status=scheduledStatus(job,facts.recentJobFailures,now)
    return {jobType,job,status}
  })
  const providerEmergency=override(runtime,'EMERGENCY_DISABLE_PROVIDER_SYNC')
  const providerStatus:SystemHealthStatus=providerEmergency?.enabled?'disabled'
    : runtime?.provider?.available===false?'incident'
      : scheduled.some((item)=>item.status==='incident')?'incident'
      : scheduled.some((item)=>item.status==='degraded')?'degraded'
        : scheduled.every((item)=>item.status==='unknown')?'unknown':'operational'
  const support=runtime?.supportDelivery??null
  const supportAge=operationalAgeHours(support?.oldestUnresolvedAt??null,now)
  const supportStatus:SystemHealthStatus=!runtime?'unknown':!support?'incident'
    :support.manualReview>0?'incident'
      :support.failed>0||(supportAge??0)>1?'degraded':'operational'
  const controlsStatus:SystemHealthStatus=!runtime||runtime.featureControls.unavailable?'incident'
    :runtime.featureControls.source==='last_known_good'?'degraded':'operational'
  const withdrawalEmergency=override(runtime,'EMERGENCY_DISABLE_WITHDRAWALS')
  const processingAge=operationalAgeHours(facts.withdrawals.oldestProcessingAt,now)
  const requestedAge=operationalAgeHours(facts.withdrawals.oldestRequestedAt,now)
  const withdrawalStatus:SystemHealthStatus=withdrawalEmergency?.enabled?'disabled'
    :(processingAge??0)>EXCEPTION_THRESHOLDS.withdrawalProcessingUrgentSeconds/3_600?'incident'
      :facts.withdrawals.failedEffectiveAllocations>0||(processingAge??0)>EXCEPTION_THRESHOLDS.withdrawalProcessingAttentionSeconds/3_600||(requestedAge??0)>EXCEPTION_THRESHOLDS.withdrawalRequestedAttentionSeconds/3_600?'degraded':'operational'
  const invalidOverrides=runtime?.emergencyOverrides.filter((item)=>!item.valid)??[]

  const components:SystemHealthComponent[]=[
    {id:'website',label:'Website / Main Worker',group:'Core',status:runtime?'unknown':'incident',
      reason:runtime?'Current Main service RPC succeeded, but recent Worker 5xx aggregates are only available in Cloudflare metrics/logs.':'Main service health diagnostics are unreachable.',
      evidenceAt:runtime?.generatedAt??generatedAt,action:'Review Workers invocation metrics, Issues, and structured worker_error events.'},
    {id:'database',label:'Database',group:'Core',status:'operational',reason:'The bounded System Health database reads completed successfully.',evidenceAt:generatedAt,action:'If unavailable, inspect Neon metrics and database_unavailable events; never expose connection details.'},
    {id:'system_controls',label:'System Controls',group:'Core',status:invalidOverrides.length>0?'incident':controlsStatus,
      reason:invalidOverrides.length>0?'One or more emergency variables are malformed and are fail-safe disabling their scope.'
        :!runtime?'Main control-plane diagnostics are unavailable.'
          :runtime.featureControls.source==='last_known_good'?'Coordinator is serving a last-known-good snapshot.'
            :`${runtime.featureControls.disabledCount} runtime controls are effectively disabled; ${runtime.featureControls.pendingExpiryCount} have timed expiry.`,
      evidenceAt:runtime?.generatedAt??null,action:'Use System Controls for normal changes; hard emergency overrides require Worker configuration/deployment.'},
    {id:'aliexpress',label:'AliExpress provider',group:'Integrations',status:providerStatus,
      reason:providerEmergency?.enabled?'Hard emergency provider synchronization override is effective.'
        :runtime?.provider?.available===false?'The provider coordinator could not be read through the Main Worker.'
        :providerStatus==='incident'?'Recent scheduled synchronization evidence includes a failure or stale success.'
          :providerStatus==='degraded'?'Recent provider synchronization evidence is degraded.'
            :providerStatus==='unknown'?'There is insufficient recent provider-operation evidence.'
              :`Recent real synchronization evidence is healthy; no synthetic provider probe was made. Coordinator counters: ${runtime?.provider?.rateLimits??0} rate limits, ${runtime?.provider?.exhaustedRetries??0} retry exhaustions, ${runtime?.provider?.rejectedOverload??0} overload rejections.`,
      evidenceAt:scheduled.map((item)=>item.job?.completedAt).filter(Boolean).sort().at(-1)??null,action:'Inspect scheduled history and provider rate-limit/retry events before changing controls.'},
    {id:'telegram',label:'Telegram',group:'Integrations',status:supportStatus==='incident'?'degraded':'unknown',
      reason:support&&support.manualReview>0?'Support delivery has ambiguous records requiring manual review.':'No active Bot API probe is made; use webhook and outbound-delivery events as evidence.',
      evidenceAt:runtime?.generatedAt??null,action:'Review support/customer delivery queues and Telegram failure events; invalid webhook-secret rejections are not incidents.'},
    {id:'authentication',label:'Authentication',group:'Integrations',status:'unknown',reason:'No synthetic login is performed and no durable auth-failure aggregate exists.',evidenceAt:null,action:'Review auth_provider_failure events and provider dashboards; user cancellations are excluded.'},
    {id:'support_delivery',label:'Support delivery',group:'Operations',status:supportStatus,
      reason:!support?'Support outbox status could not be read.'
        :`${support.pending} pending, ${support.sending} sending, ${support.failed} failed, ${support.manualReview} manual review.`,
      evidenceAt:runtime?.generatedAt??null,action:'Open Support and delivery tooling for retry/manual review; canonical messages remain stored.'},
    {id:'withdrawals',label:'Withdrawals / payout operations',group:'Operations',status:withdrawalStatus,
      reason:withdrawalEmergency?.enabled?'Hard emergency override blocks only new withdrawal submissions.'
        :`${facts.withdrawals.requested} requested, ${facts.withdrawals.processing} processing, ${facts.withdrawals.failedEffectiveAllocations} unresolved failed allocations.`,
      evidenceAt:generatedAt,action:'Investigate aging/failed work before restoration; monitoring never changes withdrawal state.'},
  ]
  const labels={payment_discovery:'Payment discovery',lifecycle:'Lifecycle sync',invalid:'Invalid reconciliation'} as const
  for(const item of scheduled)components.push({id:item.jobType,label:labels[item.jobType],group:'Operations',status:providerEmergency?.enabled?'disabled':item.status,
    reason:providerEmergency?.enabled?'Hard emergency provider synchronization override is effective.':scheduledReason(item.job,item.status),
    evidenceAt:item.job?.completedAt??null,action:'Use the corresponding runtime control for planned skips; inspect failures before retrying.'})
  return components
}
