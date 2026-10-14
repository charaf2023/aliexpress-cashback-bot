import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STATUSES=['active','waiting_staff','waiting_customer','closed','all'] as const
export type SupportInboxStatus=typeof STATUSES[number]

const iso=(value:unknown)=>new Date(String(value)).toISOString()
const num=(value:unknown)=>{const parsed=Number(value);if(!Number.isSafeInteger(parsed)||parsed<0)throw new Error('Invalid support sequence.');return parsed}

export function parseSupportInbox(url:URL){
  const status=url.searchParams.get('status')??'active',search=(url.searchParams.get('search')??'').trim()
  const page=Number(url.searchParams.get('page')??'1'),limit=Number(url.searchParams.get('limit')??'25')
  if(!STATUSES.includes(status as SupportInboxStatus)||!Number.isInteger(page)||page<1||!Number.isInteger(limit)||limit<1||limit>50||search.length>80||/[^A-Za-z0-9-]/.test(search))return null
  return{status:status as SupportInboxStatus,search:search||null,page,limit}
}

export async function listAdminSupportTickets(input:NonNullable<ReturnType<typeof parseSupportInbox>>,actorSubjectOrEnv:string|DatabaseEnv,maybeEnv?:DatabaseEnv){
  const actorSubject=typeof actorSubjectOrEnv==='string'?actorSubjectOrEnv:'test-admin-subject',env=typeof actorSubjectOrEnv==='string'?maybeEnv!:actorSubjectOrEnv
  const result=await createDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.list_support_tickets(${input.status},${input.search},${input.page},${input.limit})`)
  const total=Number(result.rows[0]?.total_count??0)
  const references=result.rows.map(row=>String(row.reference));const unread=references.length?await createDatabase(env).execute<Record<string,unknown>>(sql`select value reference from jsonb_array_elements_text(${JSON.stringify(references)}::jsonb) where admin_actions_api.is_admin_support_ticket_unread(value::uuid,${actorSubject})`):{rows:[]}
  const unreadSet=new Set(unread.rows.map(row=>String(row.reference)))
  return{items:result.rows.map(row=>({reference:String(row.reference),customerReference:String(row.customer_reference),category:String(row.category),status:String(row.status),latestMessagePreview:String(row.latest_message_preview??''),latestMessageDirection:row.latest_message_direction===null?null:String(row.latest_message_direction),createdAt:iso(row.created_at),lastActivityAt:iso(row.last_activity_at),needsAttention:row.needs_attention===true,unread:unreadSet.has(String(row.reference))})),page:input.page,total,totalPages:Math.max(1,Math.ceil(total/input.limit))}
}

export async function getAdminSupportTicket(reference:string,after:number,env:DatabaseEnv){
  if(!UUID.test(reference)||!Number.isSafeInteger(after)||after<0)return null
  const db=createDatabase(env)
  const [ticket,messages]=await Promise.all([
    db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.read_support_ticket(${reference}::uuid)`),
    db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.list_support_ticket_messages(${reference}::uuid,${after}::bigint,200)`),
  ])
  const row=ticket.rows[0];if(!row)return null
  const boundary=await db.execute<Record<string,unknown>>(sql`select admin_actions_api.latest_support_customer_message_id(${reference}::uuid) latest`)
  return{ticket:{reference:String(row.reference),customerReference:String(row.customer_reference),category:String(row.category),status:String(row.status),createdAt:iso(row.created_at),updatedAt:iso(row.updated_at),closedAt:row.closed_at===null?null:iso(row.closed_at),needsAttention:row.needs_attention===true},latestCustomerMessageId:boundary.rows[0]?.latest===null?null:num(boundary.rows[0]?.latest),messages:messages.rows.map(message=>({sequence:num(message.sequence),direction:String(message.direction),sourceSurface:String(message.source_surface),body:String(message.body),createdAt:iso(message.created_at)}))}
}

export function parseSupportReply(body:unknown){
  if(!body||typeof body!=='object'||Array.isArray(body))return null
  const row=body as Record<string,unknown>;if(Object.keys(row).some(key=>!['message','idempotencyKey'].includes(key)))return null
  const message=typeof row.message==='string'?row.message.trim():'';const idempotencyKey=validateIdempotencyKey(row.idempotencyKey)
  return message.length>=1&&message.length<=3000&&idempotencyKey?{message,idempotencyKey}:null
}
export function parseSupportStateAction(body:unknown){
  if(!body||typeof body!=='object'||Array.isArray(body))return null
  const row=body as Record<string,unknown>;if(Object.keys(row).some(key=>!['reason','idempotencyKey','confirmed'].includes(key))||row.confirmed!==true)return null
  const reason=validateReason(row.reason),idempotencyKey=validateIdempotencyKey(row.idempotencyKey)
  return reason&&reason.length>=3&&idempotencyKey?{reason,idempotencyKey,confirmed:true as const}:null
}
type Actor={subject:string;email:string|null;role:string;requestId:string}
export async function adminSupportReply(reference:string,input:NonNullable<ReturnType<typeof parseSupportReply>>,actor:Actor,env:AdminActionDatabaseEnv){
  const result=await createActionDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.reply_support_ticket(${reference}::uuid,${input.message},${actor.subject},${actor.email},${actor.role},${actor.requestId},${input.idempotencyKey})`);return result.rows[0]
}
export async function adminSupportState(action:'close'|'reopen',reference:string,input:NonNullable<ReturnType<typeof parseSupportStateAction>>,actor:Actor,env:AdminActionDatabaseEnv){
  const db=createActionDatabase(env)
  const result=action==='close'
    ?await db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.close_support_ticket(${reference}::uuid,${actor.subject},${actor.email},${actor.role},${actor.requestId},${input.idempotencyKey},${input.reason},true)`)
    :await db.execute<Record<string,unknown>>(sql`select * from admin_actions_api.reopen_support_ticket(${reference}::uuid,${actor.subject},${actor.email},${actor.role},${actor.requestId},${input.idempotencyKey},${input.reason},true)`)
  return result.rows[0]
}
