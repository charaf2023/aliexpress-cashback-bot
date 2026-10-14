import{sql}from'drizzle-orm'
import{createDatabase,type DatabaseEnv}from'../../src/db/client'
import{createActionDatabase,type AdminActionDatabaseEnv}from'./action-db'

const count=(value:unknown)=>{const parsed=Number(value);if(!Number.isSafeInteger(parsed)||parsed<0)throw new Error('Invalid unread count.');return parsed}
export async function getAdminUnreadCounts(actorSubject:string,env:DatabaseEnv){
 const result=await createDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.get_admin_unread_counts(${actorSubject})`)
 return{notifications:count(result.rows[0]?.notifications??0),support:count(result.rows[0]?.support??0)}
}
export async function markAdminNotificationRead(notificationId:number,actorSubject:string,env:AdminActionDatabaseEnv){
 const result=await createActionDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.mark_admin_notification_read(${notificationId},${actorSubject})`)
 return result.rows[0]?.result_code==='read'
}
export async function markAdminSupportTicketViewed(reference:string,throughCustomerMessageId:number,actorSubject:string,env:AdminActionDatabaseEnv){
 const result=await createActionDatabase(env).execute<Record<string,unknown>>(sql`select * from admin_actions_api.mark_admin_support_ticket_viewed(${reference}::uuid,${actorSubject},${throughCustomerMessageId})`)
 return result.rows[0]?.result_code==='read'
}
