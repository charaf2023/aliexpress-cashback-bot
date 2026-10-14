import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import type { AdminReadEnv } from './read-service'
import {
  NOTIFICATION_AUTOMATIC_RETRY_CEILING,
  NOTIFICATION_STALE_LOCK_MINUTES,
  deriveNotificationAcknowledgementEligibility,
  deriveNotificationRetryEligibility,
  safeNotificationFailureCategory,
} from './notification-read-model'

function count(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  throw new Error('Database count result is invalid.')
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Database boolean result is invalid.')
  return value
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error('Database timestamp is invalid.')
  return date.toISOString()
}

export async function getNotificationDetail(notificationId:number,actorSubjectOrEnv:string|AdminReadEnv,maybeEnv?:AdminReadEnv) {
  const actorSubject=typeof actorSubjectOrEnv==='string'?actorSubjectOrEnv:'test-admin-subject'
  const env=typeof actorSubjectOrEnv==='string'?maybeEnv!:actorSubjectOrEnv
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select
      n.id,
      n.event_type,
      n.status,
      n.attempt_count,
      n.available_at,
      n.locked_at,
      n.sent_at,
      n.created_at,
      n.last_error,
      coalesce(n.status = 'sending' and n.locked_at >= now() - interval '10 minutes', false) as actively_locked,
      coalesce(n.status = 'sending' and n.locked_at < now() - interval '10 minutes', false) as stale_lock,
      exists (
        select 1
        from admin_actions_api.notification_retry_audit_safe a
        where a.target_reference = n.id::text and a.outcome = 'completed'
      ) as manual_retry_used,
      coalesce(ack.notification_id is not null, false) as acknowledged,
      ack.acknowledged_at,
      ack.actor_email as acknowledged_by,
      ack.actor_role as acknowledgement_actor_role,
      ack.reason as acknowledgement_reason
      ,admin_actions_api.is_admin_notification_unread(n.id,${actorSubject}) as unread
    from customer_notification_outbox n
    left join admin_actions_api.notification_acknowledgements_safe ack
      on ack.notification_id = n.id
    where n.id = ${notificationId}
  `)
  const row = result.rows[0]
  if (!row) return null

  const deliveryAttempts = count(row.attempt_count)
  const activelyLocked = bool(row.actively_locked)
  const staleLock = bool(row.stale_lock)
  const manualRetryUsed = bool(row.manual_retry_used)
  const acknowledged = bool(row.acknowledged)
  const locked = row.locked_at !== null && row.locked_at !== undefined
  const facts = {
    status: String(row.status),
    deliveryAttempts,
    manualRetryUsed,
    acknowledged,
    locked,
    activelyLocked,
    staleLock,
  }
  const eligibility = deriveNotificationRetryEligibility(facts)
  const acknowledgementEligibility = deriveNotificationAcknowledgementEligibility(facts)

  return {
    id: count(row.id),
    eventType: String(row.event_type),
    status: String(row.status),
    createdAt: iso(row.created_at),
    availableAt: iso(row.available_at),
    deliveryAttempts,
    automaticRetryCeiling: NOTIFICATION_AUTOMATIC_RETRY_CEILING,
    automaticRetriesExhausted: deliveryAttempts >= NOTIFICATION_AUTOMATIC_RETRY_CEILING,
    manualRetryUsed,
    acknowledged,
    acknowledgedAt: iso(row.acknowledged_at),
    acknowledgedBy: row.acknowledged_by ? String(row.acknowledged_by) : null,
    acknowledgementActorRole: row.acknowledgement_actor_role ? String(row.acknowledgement_actor_role) : null,
    acknowledgementReason: row.acknowledgement_reason ? String(row.acknowledgement_reason) : null,
    acknowledgementEligible: acknowledgementEligibility.eligible,
    acknowledgementReasonCode: acknowledgementEligibility.reason,
    retryEligible: eligibility.eligible,
    retryReason: eligibility.reason,
    lastAttemptAt: iso(row.status === 'sending' ? row.locked_at : row.status === 'sent' ? row.sent_at : null),
    failureCategory: safeNotificationFailureCategory(row.last_error),
    lockState: staleLock ? 'stale' : activelyLocked ? 'active' : locked ? 'unexpected_lock' : 'not_locked',
    lockedAt: iso(row.locked_at),
    staleLock,
    staleLockMinutes: NOTIFICATION_STALE_LOCK_MINUTES,
    sentAt: iso(row.sent_at),
    unread:bool(row.unread??false),
  }
}

export async function listNotificationActionAudit(notificationId: number, env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select
      occurred_at,
      actor_email,
      actor_role,
      action_type,
      request_id,
      reason,
      outcome,
      before_state,
      after_state,
      error_category
    from admin_actions_api.notification_action_audit_safe
    where target_reference = ${String(notificationId)}
    order by occurred_at desc, id desc
    limit 50
  `)
  return result.rows.map((row) => ({
    occurredAt: iso(row.occurred_at),
    actor: row.actor_email ? String(row.actor_email) : 'Verified administrator',
    actorRole: String(row.actor_role),
    actionType: String(row.action_type),
    requestId: String(row.request_id),
    reason: String(row.reason),
    outcome: String(row.outcome),
    beforeState: row.before_state === null ? null : String(row.before_state),
    afterState: row.after_state === null ? null : String(row.after_state),
    errorCategory: row.error_category === null ? null : String(row.error_category),
  }))
}
