import{sql}from'drizzle-orm'
import{createDatabase}from'../../src/db/client'
import type{AdminReadEnv}from'./read-service'
import type{ChannelFunnelInput}from'./channel-funnel-query'

export interface ChannelFunnelEnv extends AdminReadEnv{ACQUISITION_TRACKING_ENABLED?:string}
const stageLabels:Record<string,string>={signup:'Signup',shopper:'Shopping offer generated',order_added:'Order added',verified:'Verified provider order',tracked:'Cashback tracked',confirmed:'Cashback confirmed',available:'Cashback available',withdrawal_requested:'Withdrawal requested',withdrawal_paid:'Withdrawal paid'}
const timingLabels:Record<string,string>={signup_to_shopping:'Signup → first shopping generation',signup_to_order_added:'Signup → first order added',claim_added_to_verified:'Claim added → verified',cashback_created_to_settled:'Cashback tracked → confirmed',cashback_settled_to_funded:'Cashback confirmed → available',available_to_withdrawal_requested:'Available → withdrawal requested',withdrawal_requested_to_paid:'Withdrawal requested → paid',signup_to_withdrawal_paid:'Signup → first paid withdrawal'}
const diagnosticLabels:Record<string,string>={awaiting_observation_overdue:'Awaiting provider observation beyond deadline',expired_unverified:'Expired unverified claims',cancelled_claim:'Cancelled claims',missing_provider_observation:'Claims without provider observation',provider_currently_invalid:'Currently invalid provider orders',verified_later_invalid:'Eligible claims later reported invalid',cashback_cancelled_before_settlement:'Cashback cancelled before settlement',settled_unfunded_reversed:'Settled, unfunded cashback reversed',lost_claim_to_verification:'Customers not reaching verification',lost_verification_to_tracked:'Verified claims without tracked cashback'}

function integer(value:unknown):number{const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid analytics count');return n}
function nullableInteger(value:unknown):number|null{return value==null?null:integer(value)}
function decimal(value:unknown):string|null{if(value==null)return null;const s=String(value);if(!/^-?\d+(?:\.\d+)?$/.test(s))throw new Error('Invalid analytics decimal');return s}

export async function getChannelFunnelAnalytics(input:ChannelFunnelInput,env:ChannelFunnelEnv){
  const db=createDatabase(env),enabled=env.ACQUISITION_TRACKING_ENABLED==='true'
  const {start,end}=input.period
  const [cohort,events,durations,diagnostics,channels]=await Promise.all([
    db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.channel_funnel_cohort(${start}::timestamptz,${end}::timestamptz,${enabled})`),
    db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.channel_funnel_events(${start}::timestamptz,${end}::timestamptz,${enabled})`),
    db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.channel_funnel_durations(${start}::timestamptz,${end}::timestamptz,${enabled})`),
    db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.channel_funnel_diagnostics(${start}::timestamptz,${end}::timestamptz)`),
    enabled?db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.channel_funnel_channels(${start}::timestamptz,${end}::timestamptz,${input.attribution},${input.entryChannel},${input.source},${input.medium},${input.campaign},${input.advancedDimension},${input.page},${input.limit},true)`):Promise.resolve({rows:[]}),
  ])
  const funnel=cohort.rows.map(row=>({key:String(row.stage_key),label:stageLabels[String(row.stage_key)]??String(row.stage_key),ordinal:integer(row.stage_ordinal),customerCount:nullableInteger(row.customer_count),availability:String(row.availability) as'available'|'unavailable',overallRatePercent:decimal(row.overall_rate),stepRatePercent:decimal(row.step_rate),sampleSize:integer(row.sample_size)}))
  const activity=events.rows.map(row=>({key:String(row.stage_key),label:stageLabels[String(row.stage_key)]??String(row.stage_key),ordinal:integer(row.stage_ordinal),customerCount:nullableInteger(row.customer_count),eventCount:nullableInteger(row.event_count),availability:String(row.availability) as'available'|'unavailable'}))
  return{
    coverage:{acquisitionTrackingEnabled:enabled,acquisitionDataAvailable:enabled,shoppingActivityAvailable:enabled,attributionCoverage:enabled?'available':'unavailable',generatedAt:new Date().toISOString(),rangeStart:start,rangeEnd:end,
      message:enabled?'Acquisition collection is active. Historical activity before enablement remains unattributed; reporting populates as new activity arrives.':'Acquisition collection is disabled. Source/campaign performance and shopping activity are unavailable; authoritative lifecycle progression remains available.'},
    view:input.view,attribution:input.attribution,timezone:'UTC' as const,
    summary:Object.fromEntries(funnel.map(stage=>[stage.key,{count:stage.customerCount,availability:stage.availability}])),
    funnel,activity,
    channels:{availability:enabled?'available':'unavailable',page:input.page,limit:input.limit,total:channels.rows.length?integer(channels.rows[0].total_groups):0,items:channels.rows.map(row=>({entryChannel:String(row.entry_channel),source:String(row.source),medium:String(row.medium),campaign:String(row.campaign),advancedValue:row.advanced_value==null?null:String(row.advanced_value),signupCustomers:integer(row.signup_customers),shopperCustomers:integer(row.shopper_customers),orderCustomers:integer(row.order_customers),paidCustomers:integer(row.paid_customers),signupToPaidRatePercent:decimal(row.signup_to_paid_rate)}))},
    durations:durations.rows.map(row=>({key:String(row.metric_key),label:timingLabels[String(row.metric_key)]??String(row.metric_key),ordinal:integer(row.metric_ordinal),sampleCount:integer(row.sample_count),medianSeconds:decimal(row.median_seconds),p75Seconds:decimal(row.p75_seconds),p90Seconds:decimal(row.p90_seconds),negativeDurationCount:integer(row.data_quality_negative_duration_count),availability:String(row.availability) as'available'|'unavailable'})),
    diagnostics:diagnostics.rows.map(row=>({code:String(row.finding_code),label:diagnosticLabels[String(row.finding_code)]??String(row.finding_code),ordinal:integer(row.finding_ordinal),customerCount:integer(row.customer_count),recordCount:integer(row.record_count)})),
    notes:['Recent signup cohorts may show lower downstream conversion because customers have had less time to progress.','Current provider status is mutable and is used only for diagnostics; milestone timestamps drive funnel progression.'],
  }
}

export async function getChannelFunnelExecutiveTrend(start:string,end:string,granularity:'day'|'week',env:AdminReadEnv){
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    with buckets as (
      select bucket_utc at time zone 'UTC' bucket from generate_series(
        date_trunc(${granularity},${start}::timestamptz at time zone 'UTC'),
        date_trunc(${granularity},(${end}::timestamptz-interval '1 microsecond') at time zone 'UTC'),
        case ${granularity} when 'day' then interval '1 day' else interval '1 week' end) bucket_utc
    ), signups as (
      select date_trunc(${granularity},created_at at time zone 'UTC') at time zone 'UTC' bucket,count(*)::int customers
      from users where created_at>=${start}::timestamptz and created_at<${end}::timestamptz group by 1
    ), paid as (
      select date_trunc(${granularity},paid_at at time zone 'UTC') at time zone 'UTC' bucket,count(distinct user_id)::int customers
      from withdrawal_requests where status='paid' and paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz group by 1
    ) select b.bucket,coalesce(s.customers,0)::int new_customers,coalesce(p.customers,0)::int paid_customers
    from buckets b left join signups s using(bucket) left join paid p using(bucket) order by b.bucket
  `)
  return result.rows.map(row=>({bucket:new Date(String(row.bucket)).toISOString(),newCustomers:integer(row.new_customers),paidCustomers:integer(row.paid_customers)}))
}

/** Phase 23's paid-customer event definition, exposed for executive period comparisons. */
export async function getChannelFunnelPaidCustomers(start:string,end:string,env:AdminReadEnv):Promise<number>{
  const db=createDatabase(env)
  const result=await db.execute<Record<string,unknown>>(sql`
    select count(distinct user_id)::int customer_count from withdrawal_requests
    where status='paid' and paid_at>=${start}::timestamptz and paid_at<${end}::timestamptz
  `)
  return integer(result.rows[0]?.customer_count??0)
}
