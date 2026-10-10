import { sql } from 'drizzle-orm'
import type { AccessIdentity } from './auth'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { ADMIN_ROLES, isSoleLegacyOwnerBootstrapSubject, validateIdempotencyKey, validateReason, type AdminActor, type AdminRole, type AdminSubjectRoleConfig } from './action-security'

export interface TeamRoleEnv extends DatabaseEnv, AdminActionDatabaseEnv, AdminSubjectRoleConfig {}
const EMAIL=/^[^\s@]+@[^\s@]+$/
const asRole=(value:unknown):AdminRole|null=>typeof value==='string'&&(ADMIN_ROLES as readonly string[]).includes(value)?value as AdminRole:null
const iso=(value:unknown)=>value===null?null:new Date(String(value)).toISOString()

export async function resolveAdminPrincipal(identity:AccessIdentity,env:TeamRoleEnv):Promise<AdminActor|null>{
  if(!identity.subject||!identity.email)return null
  const result=await createActionDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.resolve_admin_principal(${identity.subject},${identity.email},${isSoleLegacyOwnerBootstrapSubject(identity,env)})`)
  const row=result.rows[0],role=asRole(row?.role)
  if(!row||!role||row.state!=='active')return null
  return{subject:identity.subject,email:String(row.normalized_email),roles:[role],authenticatedAt:null}
}

export async function listAdminTeamMembers(page:number,env:DatabaseEnv){
  const result=await createDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.list_admin_team_members(${page},25)`)
  const total=Number(result.rows[0]?.total_count??0)
  return{items:result.rows.map(row=>({id:Number(row.principal_id),email:String(row.email),role:String(row.role),state:String(row.state),version:Number(row.version),createdAt:iso(row.created_at),createdBy:row.created_by_email===null?'Authenticated owner':String(row.created_by_email),boundAt:iso(row.bound_at),disabledAt:iso(row.disabled_at),lastActivityAt:iso(row.last_activity_at),updatedAt:iso(row.updated_at)})),page,total,totalPages:Math.max(1,Math.ceil(total/25))}
}
export async function listAdminTeamHistory(id:number,env:DatabaseEnv){
 const result=await createDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.list_admin_principal_history(${id},100)`)
 return{items:result.rows.map(row=>({actionType:String(row.action_type),oldRole:row.old_role===null?null:String(row.old_role),newRole:row.new_role===null?null:String(row.new_role),oldState:row.old_state===null?null:String(row.old_state),newState:row.new_state===null?null:String(row.new_state),version:Number(row.version),actor:row.actor_email===null?'Authenticated owner':String(row.actor_email),actorRole:String(row.actor_role),reason:String(row.reason),occurredAt:iso(row.occurred_at)}))}
}

export function parseTeamMemberCreate(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;const row=value as Record<string,unknown>
 if(Object.keys(row).some(key=>!['email','role','reason','confirmed','idempotencyKey'].includes(key))||row.confirmed!==true)return null
 const email=typeof row.email==='string'?row.email.trim().toLowerCase():'',role=asRole(row.role),reason=validateReason(row.reason),idempotencyKey=validateIdempotencyKey(row.idempotencyKey)
 return EMAIL.test(email)&&email.length<=320&&role&&reason&&reason.length>=3&&idempotencyKey?{email,role,reason,idempotencyKey,confirmed:true as const}:null
}
export function parseTeamMemberChange(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;const row=value as Record<string,unknown>
 if(Object.keys(row).some(key=>!['action','role','expectedVersion','reason','confirmed','idempotencyKey'].includes(key))||row.confirmed!==true)return null
 const action=typeof row.action==='string'&&['change_role','disable','restore','cancel_pending'].includes(row.action)?row.action:null
 const role=row.role===null||row.role===undefined?null:asRole(row.role),expectedVersion=Number(row.expectedVersion),reason=validateReason(row.reason),idempotencyKey=validateIdempotencyKey(row.idempotencyKey)
 return action&&Number.isSafeInteger(expectedVersion)&&expectedVersion>0&&reason&&reason.length>=3&&idempotencyKey&&(action!=='change_role'||role)?{action,role,expectedVersion,reason,idempotencyKey,confirmed:true as const}:null
}
type Owner={subject:string;email:string|null;role:'owner';requestId:string}
export async function createAdminTeamMember(input:NonNullable<ReturnType<typeof parseTeamMemberCreate>>,actor:Owner,env:AdminActionDatabaseEnv){
 const result=await createActionDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.create_admin_team_member(${input.email},${input.role},${actor.subject},${actor.email},${actor.role},${actor.requestId},${input.idempotencyKey},${input.reason},true)`);return result.rows[0]
}
export async function changeAdminTeamMember(id:number,input:NonNullable<ReturnType<typeof parseTeamMemberChange>>,actor:Owner,env:AdminActionDatabaseEnv){
 const result=await createActionDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.change_admin_team_member(${id},${input.action},${input.role},${input.expectedVersion},${actor.subject},${actor.email},${actor.role},${actor.requestId},${input.idempotencyKey},${input.reason},true)`);return result.rows[0]
}
