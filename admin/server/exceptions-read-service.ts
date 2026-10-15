import { sql } from 'drizzle-orm'
import { normalizeExactDecimalResult } from '../../src/cashback/balance'
import { createDatabase } from '../../src/db/client'
import type { SafeSupportExceptionEvidence } from '../../src/support/exception-read'
import type { AdminReadEnv } from './read-service'
import { EXCEPTION_AGE_SECONDS, type ExceptionsPageInput } from './exceptions-query'
import { EXCEPTION_THRESHOLDS, financialReconciliationStaleSeconds, type ScheduledExceptionJobType } from './exception-thresholds'

export type ExceptionCategory='orders'|'funding'|'withdrawals'|'payout_allocations'|'reconciliation'|'support'|'notifications'|'system_jobs'
export type ExceptionSeverity='urgent'|'attention'|'info'
export type ExceptionDomain='finance'|'operations'|'support'

export interface ExceptionQueueItem {
  id:string
  category:ExceptionCategory
  findingCode:string
  severity:ExceptionSeverity
  entityType:string
  maskedReference:string
  currentState:string
  stuckSince:string
  lastActivityAt:string|null
  ageSeconds:number
  assignedDomain:ExceptionDomain
  recommendedAction:string
  destinationPath:string
  currency:string|null
  amount:string|null
  sourceSystem:string
  relatedReconciliationFindingId:string|null
}

export interface ExceptionVisibility {financial:boolean;operations:boolean;support:boolean}
export interface ExceptionsReadEnv extends AdminReadEnv {
  FINANCIAL_RECONCILIATION_STALE_HOURS?:string
  MAIN_WORKER:{getSupportExceptionEvidence(limit:number):Promise<SafeSupportExceptionEvidence[]>}
}

interface LiveEvidence extends Omit<ExceptionQueueItem,'id'|'ageSeconds'> {key:string}

const SOURCE_LIMIT=500
const MONEY_BLOCKING_CODES=new Set([
  'withdrawal_processing_overdue','failed_effective_allocation_awaiting_action',
  'all_effective_legs_paid_parent_not_finalized','reconciliation_critical_overdue',
])

function safeCount(value:unknown):number {
  const parsed=typeof value==='number'?value:Number(value)
  if(!Number.isSafeInteger(parsed)||parsed<0)throw new Error('Exception count is invalid.')
  return parsed
}

function safeTimestamp(value:unknown):string {
  const date=value instanceof Date?value:new Date(String(value))
  if(Number.isNaN(date.getTime()))throw new Error('Exception timestamp is invalid.')
  return date.toISOString()
}

function optionalTimestamp(value:unknown):string|null{return value==null?null:safeTimestamp(value)}
function optionalDecimal(value:unknown):string|null{return value==null?null:normalizeExactDecimalResult(value,'0')}
function lastFour(value:string):string{return value.length<=4?value:value.slice(-4)}
function masked(label:string,value:string):string{return `${label} …${lastFour(value)}`}
function safeRelatedId(value:unknown):string|null{return value==null?null:String(safeCount(value))}

function mapDatabaseEvidence(row:Record<string,unknown>):LiveEvidence {
  const entityType=String(row.entity_type)
  const reference=String(row.reference)
  return {
    key:String(row.key),category:String(row.category) as ExceptionCategory,findingCode:String(row.finding_code),
    severity:String(row.severity) as ExceptionSeverity,entityType,
    maskedReference:masked(String(row.reference_label),reference),currentState:String(row.current_state),
    stuckSince:safeTimestamp(row.stuck_since),lastActivityAt:optionalTimestamp(row.last_activity_at),
    assignedDomain:String(row.assigned_domain) as ExceptionDomain,recommendedAction:String(row.recommended_action),
    destinationPath:String(row.destination_path),currency:row.currency==null?null:String(row.currency),
    amount:optionalDecimal(row.amount),sourceSystem:String(row.source_system),
    relatedReconciliationFindingId:safeRelatedId(row.reconciliation_id),
  }
}

function elapsedSeconds(stuckSince:string,now:number):number {
  const milliseconds=Math.max(0,now-Date.parse(stuckSince))
  return Math.floor(milliseconds/1000)
}

export function normalizeLiveExceptions(evidence:readonly LiveEvidence[],input:ExceptionsPageInput,now=Date.now()) {
  const byId=new Map<string,ExceptionQueueItem>()
  for(const item of evidence){
    const id=`${item.category}:${item.findingCode}:${item.entityType}:${item.key}`
    const normalized:ExceptionQueueItem={...item,id,ageSeconds:elapsedSeconds(item.stuckSince,now)}
    const previous=byId.get(id)
    if(!previous||severityRank(normalized.severity)>severityRank(previous.severity))byId.set(id,normalized)
  }
  const authorized=[...byId.values()].sort((a,b)=>severityRank(b.severity)-severityRank(a.severity)
    ||Date.parse(a.stuckSince)-Date.parse(b.stuckSince)||a.id.localeCompare(b.id))
  const summary={
    urgent:authorized.filter((item)=>item.severity==='urgent').length,
    needsAttention:authorized.filter((item)=>item.severity==='attention').length,
    oldestUnresolvedAt:authorized.at(0)?.stuckSince??null,
    customerMoneyBlocking:authorized.filter((item)=>MONEY_BLOCKING_CODES.has(item.findingCode)).length,
    supportOverdue:authorized.filter((item)=>item.category==='support').length,
  }
  const minimumAge=input.ageBand?EXCEPTION_AGE_SECONDS[input.ageBand]:0
  const filtered=authorized.filter((item)=>(!input.severity||item.severity===input.severity)
    &&(!input.category||item.category===input.category)&&(!input.entityType||item.entityType===input.entityType)
    &&(!input.assignedDomain||item.assignedDomain===input.assignedDomain)&&(!input.currency||item.currency===input.currency)
    &&item.ageSeconds>=minimumAge)
  const offset=(input.page-1)*input.limit
  return {generatedAt:new Date(now).toISOString(),summary,items:filtered.slice(offset,offset+input.limit),
    page:input.page,limit:input.limit,total:filtered.length,boundedSourceLimit:SOURCE_LIMIT}
}

function severityRank(value:ExceptionSeverity):number{return value==='urgent'?3:value==='attention'?2:1}

function supportEvidence(rows:readonly SafeSupportExceptionEvidence[],now:number):LiveEvidence[]{
  return rows.map((row)=>{
    const stuckSince=row.activityAt
    const age=elapsedSeconds(stuckSince,now)
    const terminal=row.findingCode==='support_delivery_failed'||row.findingCode==='support_delivery_manual_review'
    const severity:ExceptionSeverity=terminal||age>=EXCEPTION_THRESHOLDS.supportWaitingUrgentSeconds?'urgent':'attention'
    return {key:`${row.ticketReference}:${row.findingCode}:${row.activityAt}`,category:'support',findingCode:row.findingCode,severity,
      entityType:'support_ticket',maskedReference:masked('Ticket',row.ticketReference),currentState:row.deliveryState??row.ticketState,
      stuckSince,lastActivityAt:row.ticketUpdatedAt,assignedDomain:'support',
      recommendedAction:terminal?'Review the existing support delivery failure and canonical ticket.':'Open the ticket and continue the existing support workflow.',
      destinationPath:`/support/${encodeURIComponent(row.ticketReference)}`,currency:null,amount:null,sourceSystem:'support',
      relatedReconciliationFindingId:null}
  })
}

function jobEvidence(rows:readonly Record<string,unknown>[],now:number):LiveEvidence[]{
  const output:LiveEvidence[]=[]
  for(const row of rows){
    const jobType=String(row.job_type) as ScheduledExceptionJobType
    if(!(jobType in EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds))throw new Error('Unexpected scheduled job type.')
    const status=String(row.status),completedAt=safeTimestamp(row.completed_at)
    const lastSuccess=optionalTimestamp(row.last_success_at)
    const window=EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds[jobType]
    const failureCount=safeCount(row.recent_failures),leaseBusyCount=safeCount(row.recent_lease_busy)
    let findingCode:string|null=null,severity:ExceptionSeverity='attention',stuckSince=lastSuccess??safeTimestamp(row.first_run_at??row.completed_at)
    if(status==='skipped_disabled'){findingCode='scheduled_job_disabled';severity='info';stuckSince=completedAt}
    else if(failureCount>=EXCEPTION_THRESHOLDS.repeatedJobFailureCount){findingCode='scheduled_job_repeated_failure';severity='urgent'}
    else if(leaseBusyCount>=EXCEPTION_THRESHOLDS.repeatedJobFailureCount&&elapsedSeconds(stuckSince,now)>window){findingCode='scheduled_job_persistent_lease_busy'}
    else if(elapsedSeconds(stuckSince,now)>window){findingCode='scheduled_job_overdue';severity=elapsedSeconds(stuckSince,now)>window*2?'urgent':'attention'}
    if(!findingCode)continue
    output.push({key:jobType,category:'system_jobs',findingCode,severity,entityType:'scheduled_job',
      maskedReference:jobType.replaceAll('_',' '),currentState:status,stuckSince,lastActivityAt:completedAt,
      assignedDomain:'operations',recommendedAction:findingCode==='scheduled_job_disabled'
        ?'Review the corresponding System Control; an intentional skip is not a provider failure.'
        :'Review scheduled history and System Health before using an existing retry or control.',
      destinationPath:'/operations',currency:null,amount:null,sourceSystem:'scheduled_history',relatedReconciliationFindingId:null})
  }
  return output
}

async function readOperationalEvidence(env:AdminReadEnv):Promise<LiveEvidence[]> {
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    with latest_provider as (
      select c.id claim_id,c.order_id,c.status,max(ao.last_synced_at) last_synced_at
      from public.cashback_claims c join public.affiliate_orders ao on ao.order_id=c.order_id
      where c.status='pending' or exists(select 1 from public.cashback_items ci where ci.claim_id=c.id and ci.state='pending')
      group by c.id,c.order_id,c.status
    ), repeated_review as (
      select parent_order_id,min(id)::text key,min(occurred_at) stuck_since,max(occurred_at) last_activity_at,count(*)::int occurrences
      from order_reconciliation_api.order_reconciliation_events_safe
      where outcome='needs_review' and occurred_at>=clock_timestamp()-interval '7 days'
      group by parent_order_id having count(*)>=${EXCEPTION_THRESHOLDS.providerNeedsReviewOccurrences}
    ), phase17 as (
      select cur.*,f.id reconciliation_id,f.masked_reference,f.first_detected_at,
        ci.settled_at,a.failed_at,wr.processing_at,
        (select max(ea.paid_at) from public.withdrawal_payout_allocations ea
          where ea.withdrawal_request_id=cur.withdrawal_request_id and ea.state='paid'
          and not exists(select 1 from admin_actions_api.withdrawal_allocation_supersession_safe s where s.original_allocation_id=ea.id)) all_paid_at
      from order_reconciliation_api.financial_reconciliation_current_findings cur
      left join order_reconciliation_api.financial_reconciliation_findings_safe f on f.finding_code=cur.finding_code
        and f.status in ('open','acknowledged')
        and f.parent_order_id is not distinct from cur.parent_order_id
        and f.cashback_item_id is not distinct from cur.cashback_item_id
        and f.withdrawal_request_id is not distinct from cur.withdrawal_request_id
        and f.payout_allocation_id is not distinct from cur.payout_allocation_id
      left join public.cashback_items ci on ci.id=cur.cashback_item_id
      left join public.withdrawal_payout_allocations a on a.id=cur.payout_allocation_id
      left join public.withdrawal_requests wr on wr.id=cur.withdrawal_request_id
      where cur.finding_code in ('provider_observation_missing','settled_waiting_funding_stale',
        'failed_effective_allocation_awaiting_action','all_effective_legs_paid_parent_not_finalized')
    ), evidence as (
      select 'provider:'||claim_id key,'orders' category,'provider_observation_stale' finding_code,
        case when last_synced_at<=clock_timestamp()-interval '72 hours' then 'urgent' else 'attention' end severity,
        'parent_order' entity_type,order_id reference,'Order' reference_label,status current_state,last_synced_at stuck_since,
        last_synced_at last_activity_at,'operations' assigned_domain,'Open the order and use the existing recheck when authorized.' recommended_action,
        '/orders/'||order_id destination_path,null::text currency,null::numeric amount,'provider_observation' source_system,null::bigint reconciliation_id
      from latest_provider where last_synced_at<=clock_timestamp()-interval '24 hours'
      union all
      select 'review:'||key,'orders','provider_needs_review_repeated','attention','parent_order',parent_order_id,'Order','needs_review',
        stuck_since,last_activity_at,'operations','Open the order and canonical reconciliation evidence.','/orders/'||parent_order_id,
        null,null,'provider_reconciliation',null from repeated_review
      union all
      select 'funding_batch:'||id,'funding','funding_draft_stale',
        case when created_at<=clock_timestamp()-interval '30 days' then 'urgent' else 'attention' end,'funding_batch',id::text,'Funding batch',status,
        created_at,updated_at,'finance','Open the funding batch and continue the existing reviewed funding workflow.','/funding/'||id,
        currency,coalesce(funded_cashback_total,net_received_amount,gross_withdrawal_amount),'funding',null
      from public.funding_batches where status='draft' and created_at<=clock_timestamp()-interval '7 days'
      union all
      select 'withdrawal:'||id,'withdrawals','withdrawal_requested_overdue',
        case when requested_at<=clock_timestamp()-interval '72 hours' then 'urgent' else 'attention' end,'withdrawal',id::text,'Withdrawal',status,
        requested_at,updated_at,'finance','Open the withdrawal and use the existing processing workflow.','/withdrawals/'||id,
        'USD',requested_amount_usd,'withdrawals',null
      from public.withdrawal_requests where status='requested' and requested_at<=clock_timestamp()-interval '24 hours'
      union all
      select 'withdrawal:'||id,'withdrawals','withdrawal_processing_overdue',
        case when processing_at<=clock_timestamp()-interval '168 hours' then 'urgent' else 'attention' end,'withdrawal',id::text,'Withdrawal',status,
        processing_at,updated_at,'finance','Open the withdrawal and review effective payout allocations.','/withdrawals/'||id,
        'USD',requested_amount_usd,'withdrawals',null
      from public.withdrawal_requests where status='processing' and processing_at<=clock_timestamp()-interval '24 hours'
      union all
      select 'claim:'||coalesce(cashback_item_id::text,parent_order_id),'orders','order_verification_overdue',
        case when c.verification_expires_at<=clock_timestamp()-interval '2 hours' then 'urgent' else 'attention' end,
        'claim',coalesce(parent_order_id,'unknown'),'Order','awaiting_order',c.verification_expires_at,c.last_checked_at,'operations',recommended_action,
        '/orders/'||parent_order_id,null,null,'financial_reconciliation',reconciliation_id
      from phase17 p join public.cashback_claims c on c.order_id=p.parent_order_id where finding_code='provider_observation_missing'
      union all
      select 'cashback_item:'||cashback_item_id,'funding','settled_waiting_funding_stale',
        case when settled_at<=clock_timestamp()-interval '30 days' then 'urgent' else 'attention' end,'cashback_item',cashback_item_id::text,'Cashback item',
        'settled_waiting_withdrawal',settled_at,settled_at,'finance',recommended_action,'/funding',currency,expected_amount,'financial_reconciliation',reconciliation_id
      from phase17 where finding_code='settled_waiting_funding_stale'
      union all
      select 'allocation:'||payout_allocation_id,'payout_allocations','failed_effective_allocation_awaiting_action','urgent','payout_allocation',
        payout_allocation_id::text,'Payout allocation','failed',coalesce(failed_at,first_detected_at),coalesce(failed_at,first_detected_at),'finance',recommended_action,
        '/withdrawals/'||withdrawal_request_id,currency,expected_amount,'financial_reconciliation',reconciliation_id
      from phase17 where finding_code='failed_effective_allocation_awaiting_action'
      union all
      select 'withdrawal:'||withdrawal_request_id,'withdrawals','all_effective_legs_paid_parent_not_finalized','urgent','withdrawal',
        withdrawal_request_id::text,'Withdrawal','processing',all_paid_at,coalesce(all_paid_at,processing_at),'finance',recommended_action,
        '/withdrawals/'||withdrawal_request_id,currency,expected_amount,'financial_reconciliation',reconciliation_id
      from phase17 where finding_code='all_effective_legs_paid_parent_not_finalized'
        and all_paid_at<=clock_timestamp()-interval '1 hour'
    ) select * from evidence order by stuck_since asc,key asc limit ${SOURCE_LIMIT}
  `)
  return result.rows.map(mapDatabaseEvidence)
}

async function readNotificationEvidence(env:AdminReadEnv):Promise<LiveEvidence[]> {
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    select n.id::text key,'notifications' category,
      case when n.status='sending' and n.locked_at<=clock_timestamp()-interval '10 minutes' then 'notification_stale_lock'
        when n.status='manual_review' then 'notification_manual_review'
        when n.status='failed' and n.attempt_count>=${EXCEPTION_THRESHOLDS.notificationRetryCeiling} then 'notification_retry_exhausted'
        when n.status='failed' then 'notification_failed_unacknowledged' else 'notification_pending_overdue' end finding_code,
      case when n.status in ('failed','manual_review') then 'urgent' else 'attention' end severity,'notification' entity_type,n.id::text reference,
      'Notification' reference_label,n.status current_state,
      case when n.status='sending' then coalesce(n.locked_at,n.created_at) else n.created_at end stuck_since,
      coalesce(n.locked_at,n.available_at,n.created_at) last_activity_at,'support' assigned_domain,
      'Open notification delivery detail and use only the existing retry or acknowledgement action.' recommended_action,
      '/notifications/'||n.id destination_path,null::text currency,null::numeric amount,'customer_notification_outbox' source_system,
      null::bigint reconciliation_id
    from public.customer_notification_outbox n
    left join admin_actions_api.notification_acknowledgements_safe ack on ack.notification_id=n.id
    where (n.status='pending' and n.created_at<=clock_timestamp()-interval '1 hour')
      or (n.status='sending' and n.locked_at<=clock_timestamp()-interval '10 minutes')
      or n.status='manual_review'
      or (n.status='failed' and ack.notification_id is null)
    order by stuck_since asc,n.id asc limit ${SOURCE_LIMIT}
  `)
  return result.rows.map(mapDatabaseEvidence)
}

async function readReconciliationEvidence(env:ExceptionsReadEnv):Promise<LiveEvidence[]> {
  const db=createDatabase(env),staleSeconds=financialReconciliationStaleSeconds(env.FINANCIAL_RECONCILIATION_STALE_HOURS)
  const result=await db.execute<Record<string,unknown>>(sql`
    with reopen_counts as (
      select finding_id,count(*)::int reopened_count,min(reviewed_at) first_reopened_at
      from order_reconciliation_api.financial_reconciliation_reviews_safe where review_action='reopened' group by finding_id
    ), current_findings as (
      select f.*,coalesce(r.reopened_count,0) reopened_count,r.first_reopened_at
      from order_reconciliation_api.financial_reconciliation_findings_safe f left join reopen_counts r on r.finding_id=f.id
      where f.status in ('open','acknowledged') and exists(
        select 1 from order_reconciliation_api.financial_reconciliation_current_findings c
        where c.finding_code=f.finding_code and c.parent_order_id is not distinct from f.parent_order_id
          and c.cashback_item_id is not distinct from f.cashback_item_id
          and c.withdrawal_request_id is not distinct from f.withdrawal_request_id
          and c.payout_allocation_id is not distinct from f.payout_allocation_id)
    ) select id::text key,'reconciliation' category,
      case when severity='critical' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval then 'reconciliation_critical_overdue'
        when status='acknowledged' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval then 'reconciliation_acknowledged_overdue'
        else 'reconciliation_recurring' end finding_code,
      case when severity='critical' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval then 'urgent' else 'attention' end severity,
      'reconciliation_finding' entity_type,id::text reference,'Finding' reference_label,status current_state,first_detected_at stuck_since,
      last_observed_at last_activity_at,'finance' assigned_domain,recommended_action,'/financial-reconciliation/'||id destination_path,
      currency,coalesce(abs(difference_amount),expected_amount,observed_amount) amount,'financial_reconciliation' source_system,id reconciliation_id
    from current_findings where (severity='critical' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval)
      or (status='acknowledged' and severity<>'critical' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval)
      or (reopened_count>=2 and not (severity='critical' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval)
        and not (status='acknowledged' and first_detected_at<=clock_timestamp()-(${staleSeconds}::text||' seconds')::interval))
    order by stuck_since asc,id asc limit ${SOURCE_LIMIT}
  `)
  return result.rows.map(mapDatabaseEvidence)
}

async function readJobEvidence(env:AdminReadEnv,now:number):Promise<LiveEvidence[]> {
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    with latest as (select distinct on(job_type) job_type,status,completed_at from operations_api.scheduled_job_runs
      order by job_type,completed_at desc), aggregates as (
      select job_type,min(completed_at) first_run_at,max(completed_at) filter(where status='succeeded') last_success_at,
        count(*) filter(where status='failed' and completed_at>=clock_timestamp()-interval '1 hour')::int recent_failures,
        count(*) filter(where status='lease_busy' and completed_at>=clock_timestamp()-case job_type
          when 'payment_discovery' then interval '30 minutes' when 'lifecycle' then interval '4 hours' else interval '52 hours' end)::int recent_lease_busy
      from operations_api.scheduled_job_runs group by job_type)
    select l.*,a.last_success_at,a.recent_failures,a.recent_lease_busy from latest l join aggregates a using(job_type)
  `)
  return jobEvidence(result.rows,now)
}

export async function getExceptions(input:ExceptionsPageInput,visibility:ExceptionVisibility,env:ExceptionsReadEnv,now=Date.now()) {
  const tasks:Promise<LiveEvidence[]>[]=[]
  if(visibility.financial||visibility.operations)tasks.push(readOperationalEvidence(env))
  if(visibility.financial)tasks.push(readReconciliationEvidence(env))
  if(visibility.operations||visibility.support)tasks.push(readNotificationEvidence(env))
  if(visibility.financial||visibility.operations)tasks.push(readJobEvidence(env,now))
  if(visibility.operations||visibility.support)tasks.push(env.MAIN_WORKER.getSupportExceptionEvidence(250).then((rows)=>supportEvidence(rows,now)))
  const evidence=(await Promise.all(tasks)).flat().filter((item)=>{
    if(item.category==='support'||item.category==='notifications')return visibility.support||visibility.operations
    if(item.category==='reconciliation')return visibility.financial
    if(item.category==='system_jobs')return visibility.operations||visibility.financial
    return visibility.financial||visibility.operations
  })
  return normalizeLiveExceptions(evidence,input,now)
}

const EXECUTIVE_EXCEPTION_LABELS:Record<string,string>={
  provider_observation_stale:'Provider observation is overdue',provider_needs_review_repeated:'Orders repeatedly need review',
  funding_draft_stale:'Funding drafts are overdue',withdrawal_requested_overdue:'Requested withdrawals are overdue',
  withdrawal_processing_overdue:'Processing withdrawals are overdue',order_verification_overdue:'Order verification is overdue',
  settled_waiting_funding_stale:'Confirmed cashback is waiting for funding',failed_effective_allocation_awaiting_action:'Failed payouts require action',
  all_effective_legs_paid_parent_not_finalized:'Paid withdrawals await finalization',reconciliation_critical_overdue:'Critical reconciliation findings are overdue',
  reconciliation_acknowledged_overdue:'Acknowledged reconciliation findings are overdue',reconciliation_recurring:'Reconciliation findings have recurred',
  notification_stale_lock:'Notification delivery is stuck',notification_manual_review:'Notification delivery requires manual review',
  notification_retry_exhausted:'Notification retries are exhausted',notification_failed_unacknowledged:'Notification failures require acknowledgement',
  notification_pending_overdue:'Notifications are pending too long',scheduled_job_disabled:'A scheduled job is intentionally disabled',
  scheduled_job_repeated_failure:'Scheduled jobs are repeatedly failing',scheduled_job_persistent_lease_busy:'Scheduled jobs repeatedly find the lease busy',
  scheduled_job_overdue:'Scheduled job evidence is overdue',support_delivery_failed:'Support delivery failed',
  support_delivery_manual_review:'Support delivery requires manual review',support_waiting_staff:'Customers are waiting for support',
}

export interface ExecutiveExceptionSignal {
  signalKey:string
  category:ExceptionCategory
  severity:ExceptionSeverity
  label:string
  count:number
  oldestAgeSeconds:number
  drillDown:string
}

/** Role-scoped aggregate exception evidence. Individual references never leave this helper. */
export async function getExecutiveExceptionSummary(visibility:ExceptionVisibility,env:ExceptionsReadEnv,now=Date.now()){
  const financeOnly=visibility.financial&&!visibility.operations&&!visibility.support
  const page=await getExceptions({page:1,limit:SOURCE_LIMIT,...(financeOnly?{assignedDomain:'finance' as const}:{})},visibility,env,now)
  // A partial page must never masquerade as an exact executive issue count.
  if(page.total>page.items.length)throw new Error('Executive exception evidence exceeds bounded read')
  const groups=new Map<string,ExecutiveExceptionSignal>()
  for(const item of page.items){
    const key=`${item.severity}:${item.category}:${item.findingCode}:${item.destinationPath.split('/').slice(0,2).join('/')||'/'}`
    const existing=groups.get(key)
    if(existing){existing.count+=1;existing.oldestAgeSeconds=Math.max(existing.oldestAgeSeconds,item.ageSeconds);continue}
    groups.set(key,{signalKey:item.findingCode,category:item.category,severity:item.severity,
      label:EXECUTIVE_EXCEPTION_LABELS[item.findingCode]??`${item.category.replaceAll('_',' ')} requires review`,
      count:1,oldestAgeSeconds:item.ageSeconds,drillDown:item.destinationPath.split('/').slice(0,2).join('/')||'/'})
  }
  const signals=[...groups.values()].sort((a,b)=>severityRank(b.severity)-severityRank(a.severity)||b.oldestAgeSeconds-a.oldestAgeSeconds||a.signalKey.localeCompare(b.signalKey))
  return {generatedAt:page.generatedAt,summary:{critical:signals.filter(item=>item.severity==='urgent').reduce((sum,item)=>sum+item.count,0),
    attention:signals.filter(item=>item.severity==='attention').reduce((sum,item)=>sum+item.count,0),
    info:signals.filter(item=>item.severity==='info').reduce((sum,item)=>sum+item.count,0)},signals}
}
