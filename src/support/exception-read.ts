import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'

export interface SafeSupportExceptionEvidence {
  findingCode:'support_waiting_staff_overdue'|'support_delivery_stuck'|'support_delivery_failed'|'support_delivery_manual_review'
  ticketReference:string
  ticketState:string
  deliveryState:string|null
  ticketUpdatedAt:string
  activityAt:string
  availableAt:string|null
  lockedAt:string|null
  attemptCount:number
}

function safeTimestamp(value:unknown):string {
  const date=value instanceof Date?value:new Date(String(value))
  if(Number.isNaN(date.getTime()))throw new Error('Support exception timestamp is invalid.')
  return date.toISOString()
}

function safeOptionalTimestamp(value:unknown):string|null{return value==null?null:safeTimestamp(value)}
function safeCount(value:unknown):number {
  const parsed=typeof value==='number'?value:Number(value)
  if(!Number.isSafeInteger(parsed)||parsed<0)throw new Error('Support exception count is invalid.')
  return parsed
}

export async function readSupportExceptionEvidence(env:DatabaseEnv,limit=100):Promise<SafeSupportExceptionEvidence[]> {
  if(!Number.isSafeInteger(limit)||limit<1||limit>250)throw new Error('Support exception limit is invalid.')
  const result=await createDatabase(env).execute<Record<string,unknown>>(sql`
    with evidence as (
      select 'support_waiting_staff_overdue'::text finding_code,t.web_reference,t.status ticket_state,
        null::text delivery_state,t.updated_at ticket_updated_at,t.updated_at activity_at,
        null::timestamptz available_at,null::timestamptz locked_at,0::integer attempt_count
      from public.support_tickets t
      where t.status='waiting_staff' and t.updated_at<=clock_timestamp()-interval '4 hours'
      union all
      select case when o.status='manual_review' then 'support_delivery_manual_review'
          when o.status='failed' then 'support_delivery_failed' else 'support_delivery_stuck' end,
        t.web_reference,t.status,o.status,t.updated_at,
        case when o.status='sending' then coalesce(o.locked_at,o.created_at) else o.created_at end,
        o.available_at,o.locked_at,o.attempt_count
      from public.support_delivery_outbox o join public.support_tickets t on t.id=o.ticket_id
      where o.status in ('failed','manual_review')
        or (o.status='pending' and o.created_at<=clock_timestamp()-interval '1 hour')
        or (o.status='sending' and o.locked_at<=clock_timestamp()-interval '10 minutes')
    )
    select * from evidence order by activity_at asc,web_reference asc limit ${limit}
  `)
  return result.rows.map((row)=>({
    findingCode:String(row.finding_code) as SafeSupportExceptionEvidence['findingCode'],
    ticketReference:String(row.web_reference),ticketState:String(row.ticket_state),
    deliveryState:row.delivery_state==null?null:String(row.delivery_state),
    ticketUpdatedAt:safeTimestamp(row.ticket_updated_at),activityAt:safeTimestamp(row.activity_at),
    availableAt:safeOptionalTimestamp(row.available_at),lockedAt:safeOptionalTimestamp(row.locked_at),
    attemptCount:safeCount(row.attempt_count),
  }))
}
