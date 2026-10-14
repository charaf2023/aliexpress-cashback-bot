import { sql } from 'drizzle-orm'
import { createDatabase } from '../../src/db/client'
import type { AdminReadEnv, PageResult } from './read-service'
import {
  NOTIFICATION_AUTOMATIC_RETRY_CEILING,
  NOTIFICATION_STALE_LOCK_MINUTES,
  deriveNotificationAcknowledgementEligibility,
  deriveNotificationRetryEligibility,
  safeNotificationFailureCategory,
} from './notification-read-model'

export const ADMIN_NOTIFICATION_STATUSES = ['pending', 'sending', 'sent', 'failed', 'manual_review', 'not_applicable'] as const
export const ADMIN_NOTIFICATION_RETRY_FILTERS = ['eligible', 'ineligible'] as const
export const ADMIN_NOTIFICATION_MANUAL_FILTERS = ['used', 'unused'] as const
export const ADMIN_NOTIFICATION_FAILURE_FILTERS = ['delivery_failed', 'delivery_retryable', 'delivery_terminal', 'delivery_ambiguous', 'unknown'] as const
export const ADMIN_NOTIFICATION_STALE_FILTERS = ['true', 'false'] as const
export const ADMIN_NOTIFICATION_ACKNOWLEDGEMENT_FILTERS = ['acknowledged', 'unacknowledged'] as const

export interface NotificationPageInput {
  page: number
  limit: number
  search?: string
  status?: typeof ADMIN_NOTIFICATION_STATUSES[number]
  retry?: typeof ADMIN_NOTIFICATION_RETRY_FILTERS[number]
  manualRetry?: typeof ADMIN_NOTIFICATION_MANUAL_FILTERS[number]
  failureCategory?: typeof ADMIN_NOTIFICATION_FAILURE_FILTERS[number]
  stale?: typeof ADMIN_NOTIFICATION_STALE_FILTERS[number]
  acknowledgement?: typeof ADMIN_NOTIFICATION_ACKNOWLEDGEMENT_FILTERS[number]
  from?: string
  to?: string
}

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

function mapNotificationRow(row: Record<string, unknown>) {
  const attempts = count(row.attempt_count)
  const staleLock = bool(row.stale_lock)
  const activeLock = bool(row.active_lock)
  const manualRetryUsed = bool(row.manual_retry_used)
  const acknowledged = bool(row.acknowledged)
  const locked = row.locked_at !== null && row.locked_at !== undefined
  const facts = {
    status: String(row.status),
    deliveryAttempts: attempts,
    manualRetryUsed,
    acknowledged,
    locked,
    activelyLocked: activeLock,
    staleLock,
  }
  const eligibility = deriveNotificationRetryEligibility(facts)
  const acknowledgementEligibility = deriveNotificationAcknowledgementEligibility(facts)
  return {
    id: count(row.id),
    eventType: String(row.event_type),
    status: String(row.status),
    attempts,
    lastAttemptAt: iso(row.status === 'sending' ? row.locked_at : row.status === 'sent' ? row.sent_at : null),
    availableAt: iso(row.available_at),
    lockedAt: iso(row.locked_at),
    sentAt: iso(row.sent_at),
    createdAt: iso(row.created_at),
    failureCategory: safeNotificationFailureCategory(row.last_error),
    lockState: staleLock ? 'stale' : activeLock ? 'active' : locked ? 'unexpected_lock' : 'not_locked',
    staleLock,
    manualRetryUsed,
    acknowledged,
    acknowledgedAt: iso(row.acknowledged_at),
    acknowledgementEligible: acknowledgementEligibility.eligible,
    acknowledgementReasonCode: acknowledgementEligibility.reason,
    retryEligible: eligibility.eligible,
    retryReason: eligibility.reason,
    unread:bool(row.unread??false),
  }
}

export async function getNotificationMetrics(env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    with retry_audit as (
      select target_reference, bool_or(outcome = 'completed') as manual_retry_used
      from admin_actions_api.notification_retry_audit_safe
      group by target_reference
    )
    select
      count(*) filter (where n.status = 'pending')::int as pending,
      count(*) filter (where n.status = 'sending')::int as sending,
      count(*) filter (where n.status = 'sent')::int as sent,
      count(*) filter (where n.status = 'failed')::int as failed,
      count(*) filter (where n.status = 'failed' and n.attempt_count = 8 and not coalesce(a.manual_retry_used, false))::int as retryable,
      count(*) filter (where coalesce(a.manual_retry_used, false))::int as manual_retry_used,
      count(*) filter (where ack.notification_id is not null)::int as acknowledged,
      count(*) filter (where n.status = 'sending' and n.locked_at < now() - interval '10 minutes')::int as stale_locks,
      count(*) filter (where n.status = 'sent' and n.sent_at >= now() - interval '24 hours')::int as sent_last_24h
    from customer_notification_outbox n
    left join retry_audit a on a.target_reference = n.id::text
    left join admin_actions_api.notification_acknowledgements_safe ack on ack.notification_id = n.id
  `)
  const row = result.rows[0] ?? {}
  return {
    pending: count(row.pending ?? 0),
    sending: count(row.sending ?? 0),
    sent: count(row.sent ?? 0),
    failed: count(row.failed ?? 0),
    retryable: count(row.retryable ?? 0),
    manualRetryUsed: count(row.manual_retry_used ?? 0),
    acknowledged: count(row.acknowledged ?? 0),
    staleLocks: count(row.stale_locks ?? 0),
    sentLast24Hours: count(row.sent_last_24h ?? 0),
    staleLockMinutes: NOTIFICATION_STALE_LOCK_MINUTES,
    automaticRetryCeiling: NOTIFICATION_AUTOMATIC_RETRY_CEILING,
  }
}

export async function listOperationalNotifications(
  input: NotificationPageInput,
  actorSubjectOrEnv:string|AdminReadEnv,
  maybeEnv?: AdminReadEnv,
): Promise<PageResult<ReturnType<typeof mapNotificationRow>>> {
  const actorSubject=typeof actorSubjectOrEnv==='string'?actorSubjectOrEnv:'test-admin-subject'
  const env=typeof actorSubjectOrEnv==='string'?maybeEnv!:actorSubjectOrEnv
  const db = createDatabase(env)
  const status = input.status ?? ''
  const retry = input.retry ?? ''
  const manualRetry = input.manualRetry ?? ''
  const failureCategory = input.failureCategory ?? ''
  const stale = input.stale ?? ''
  const acknowledgement = input.acknowledgement ?? ''
  const searchId = input.search ? Number(input.search) : 0
  const from = input.from ? new Date(input.from) : new Date(0)
  const to = input.to ? new Date(input.to) : new Date('9999-12-31T23:59:59.999Z')
  const offset = (input.page - 1) * input.limit
  const query = sql`
    with retry_audit as (
      select target_reference, bool_or(outcome = 'completed') as manual_retry_used
      from admin_actions_api.notification_retry_audit_safe
      group by target_reference
    ), filtered as (
      select
        n.id, n.event_type, n.status, n.attempt_count, n.available_at, n.locked_at,
        n.sent_at, n.created_at, n.last_error,
        coalesce(a.manual_retry_used, false) as manual_retry_used,
        coalesce(ack.notification_id is not null, false) as acknowledged,
        admin_actions_api.is_admin_notification_unread(n.id,${actorSubject}) as unread,
        ack.acknowledged_at,
        coalesce(n.status = 'sending' and n.locked_at >= now() - interval '10 minutes', false) as active_lock,
        coalesce(n.status = 'sending' and n.locked_at < now() - interval '10 minutes', false) as stale_lock
      from customer_notification_outbox n
      left join retry_audit a on a.target_reference = n.id::text
      left join admin_actions_api.notification_acknowledgements_safe ack on ack.notification_id = n.id
      where (${status === ''} or n.status = ${status})
        and (${!input.search} or n.id = ${searchId})
        and n.created_at >= ${from}
        and n.created_at <= ${to}
        and (${retry === ''}
          or (${retry === 'eligible'} and n.status = 'failed' and n.attempt_count = 8 and not coalesce(a.manual_retry_used, false))
          or (${retry === 'ineligible'} and not (n.status = 'failed' and n.attempt_count = 8 and not coalesce(a.manual_retry_used, false))))
        and (${manualRetry === ''}
          or (${manualRetry === 'used'} and coalesce(a.manual_retry_used, false))
          or (${manualRetry === 'unused'} and not coalesce(a.manual_retry_used, false)))
        and (${failureCategory === ''}
          or (${failureCategory === 'delivery_failed'} and n.last_error = 'delivery_failed')
          or (${failureCategory === 'delivery_retryable'} and n.last_error = 'delivery_retryable')
          or (${failureCategory === 'delivery_terminal'} and n.last_error = 'delivery_terminal')
          or (${failureCategory === 'delivery_ambiguous'} and n.last_error = 'delivery_ambiguous')
          or (${failureCategory === 'unknown'} and n.last_error is not null and n.last_error not in ('delivery_failed','delivery_retryable','delivery_terminal','delivery_ambiguous')))
        and (${stale === ''}
          or (${stale === 'true'} and n.status = 'sending' and n.locked_at < now() - interval '10 minutes')
          or (${stale === 'false'} and not (n.status = 'sending' and n.locked_at < now() - interval '10 minutes')))
        and (${acknowledgement === ''}
          or (${acknowledgement === 'acknowledged'} and ack.notification_id is not null)
          or (${acknowledgement === 'unacknowledged'} and ack.notification_id is null))
    )
  `
  const totalResult = await db.execute<Record<string, unknown>>(sql`${query} select count(*)::int as total from filtered`)
  const rows = await db.execute<Record<string, unknown>>(sql`${query} select * from filtered order by created_at desc, id desc limit ${input.limit} offset ${offset}`)
  return { items: rows.rows.map(mapNotificationRow), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}
