import { and, count, eq, isNull, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { customerNotificationOutbox } from '../db/schema'

export async function countCustomerUnreadNotifications(userId:number,env:DatabaseEnv):Promise<number>{
  const rows=await createDatabase(env).select({value:count()}).from(customerNotificationOutbox)
    .where(and(eq(customerNotificationOutbox.userId,userId),isNull(customerNotificationOutbox.readAt)))
  return Number(rows[0]?.value??0)
}

export async function markCustomerNotificationRead(userId:number,notificationId:number,env:DatabaseEnv){
  const result=await createDatabase(env).execute<Record<string,unknown>>(sql`
    select * from cashly_runtime_api.mark_customer_notification_read(${userId},${notificationId})
  `)
  const row=result.rows[0]
  if(!row||row.result_code!=='read')return null
  return{notificationId,readAt:new Date(String(row.read_at)).toISOString()}
}
