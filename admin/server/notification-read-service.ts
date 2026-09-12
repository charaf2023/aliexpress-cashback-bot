import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import type { AdminReadEnv } from './read-service'
import {
  NOTIFICATION_AUTOMATIC_RETRY_CEILING,
  NOTIFICATION_STALE_LOCK_MINUTES,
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

export async function getNotificationDetail(notificationId: number, env: AdminReadEnv) {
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
      ) as manual_retry_used
    from customer_notification_outbox n
    where n.id = ${notificationId}
  `)
  const row = result.rows[0]
  if (!row) return null

  const deliveryAttempts = count(row.attempt_count)
  const activelyLocked = bool(row.actively_locked)
  const staleLock = bool(row.stale_lock)
  const manualRetryUsed = bool(row.manual_retry_used)
  const eligibility = deriveNotificationRetryEligibility({
    status: String(row.status),
    deliveryAttempts,
    manualRetryUsed,
    activelyLocked,
    staleLock,
  })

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
    retryEligible: eligibility.eligible,
    retryReason: eligibility.reason,
    lastAttemptAt: iso(row.status === 'sending' ? row.locked_at : row.status === 'sent' ? row.sent_at : null),
    failureCategory: safeNotificationFailureCategory(row.last_error),
    lockState: staleLock ? 'stale' : activelyLocked ? 'active' : 'not_locked',
    lockedAt: iso(row.locked_at),
    staleLock,
    staleLockMinutes: NOTIFICATION_STALE_LOCK_MINUTES,
    sentAt: iso(row.sent_at),
  }
}

export async function listNotificationRetryAudit(notificationId: number, env: AdminReadEnv) {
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
    from admin_actions_api.notification_retry_audit_safe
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
