import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export interface RetryFailedNotificationInput {
  notificationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: string
  requestId: string
  idempotencyKey: string
  reason: string
}

export interface RetryFailedNotificationResult {
  result_code: 'retry_scheduled' | 'duplicate' | 'not_found' | 'not_retryable'
  resulting_status: string | null
  resulting_attempt_count: number | null
}

export async function retryFailedNotification(input: RetryFailedNotificationInput, env: AdminActionDatabaseEnv): Promise<RetryFailedNotificationResult> {
  const db = createActionDatabase(env)
  const result = await db.execute(sql`select * from admin_actions_api.retry_failed_notification(${input.notificationId}, ${input.actorSubject}, ${input.actorEmail}, ${input.actorRole}, ${input.requestId}, ${input.idempotencyKey}, ${input.reason})`)
  const row = (result.rows as unknown as RetryFailedNotificationResult[])[0]
  if (!row) throw new Error('Action procedure returned no result.')
  return row
}


export interface AcknowledgeFailedNotificationInput {
  notificationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: string
  requestId: string
  idempotencyKey: string
  reason: string
}

export interface AcknowledgeFailedNotificationResult {
  result_code: 'acknowledged' | 'duplicate' | 'not_found' | 'not_acknowledgeable' | 'already_acknowledged'
  resulting_status: string | null
  acknowledged_at: string | null
}

export async function acknowledgeFailedNotification(
  input: AcknowledgeFailedNotificationInput,
  env: AdminActionDatabaseEnv,
): Promise<AcknowledgeFailedNotificationResult> {
  const db = createActionDatabase(env)
  const result = await db.execute(sql`select * from admin_actions_api.acknowledge_failed_notification(${input.notificationId}, ${input.actorSubject}, ${input.actorEmail}, ${input.actorRole}, ${input.requestId}, ${input.idempotencyKey}, ${input.reason})`)
  const row = (result.rows as unknown as AcknowledgeFailedNotificationResult[])[0]
  if (!row) throw new Error('Action procedure returned no result.')
  return row
}
