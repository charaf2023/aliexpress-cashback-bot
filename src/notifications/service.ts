import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  customerNotificationOutbox,
  users,
} from '../db/schema'
import { createTelegramClient, TelegramClientError, type TelegramEnv } from '../telegram/client'
import { parseCustomerNotification } from './catalog'
import { renderNotification, type CustomerNotification } from './render'

export type NotificationEnv = DatabaseEnv & TelegramEnv

export async function enqueueCustomerNotification(
  input: {
    userId: number
    eventType: string
    dedupeKey: string
    payload: CustomerNotification
  },
  env: DatabaseEnv,
): Promise<boolean> {
  const db = createDatabase(env)
  const inserted = await db.insert(customerNotificationOutbox).values({
    userId: input.userId,
    eventType: input.eventType,
    dedupeKey: input.dedupeKey,
    payload: JSON.stringify(input.payload),
  }).onConflictDoNothing({ target: customerNotificationOutbox.dedupeKey }).returning({ id: customerNotificationOutbox.id })
  return inserted.length > 0
}

export async function enqueueNotificationForTelegramUser(
  telegramUserId: string,
  input: Omit<Parameters<typeof enqueueCustomerNotification>[0], 'userId'>,
  env: DatabaseEnv,
): Promise<boolean> {
  const db = createDatabase(env)
  const [user] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.telegramUserId, telegramUserId), isNull(users.accountClosedAt))).limit(1)
  return user ? enqueueCustomerNotification({ ...input, userId: user.id }, env) : false
}

export async function deliverCustomerNotifications(
  env: NotificationEnv,
  limit = 10,
): Promise<{ sent: number; pending: number }> {
  const db = createDatabase(env)
  type ClaimedNotification = { id: number; telegram_user_id: string; locale: string; event_type: string; payload: string; attempt_count: number }
  const batch = await db.execute<{ claimed: ClaimedNotification[]; pending: number }>(sql`
    with inapplicable as (
      update customer_notification_outbox n
      set status='not_applicable',locked_at=null,last_error=null
      from users u where u.id=n.user_id and (u.telegram_user_id is null or u.account_closed_at is not null)
        and n.status in ('pending','sending') returning n.id
    ), candidates as (
      select n.id from customer_notification_outbox n join users u on u.id=n.user_id
      where u.telegram_user_id is not null and u.account_closed_at is null
        and ((n.status = 'pending' and n.available_at <= now())
         or (n.status = 'sending' and n.locked_at < now() - interval '10 minutes'))
      order by id
      limit ${Math.min(Math.max(limit, 1), 25)}
      for update skip locked
    ), updated as (
      update customer_notification_outbox n
      set status = 'sending', locked_at = now(), attempt_count = n.attempt_count + 1
      from candidates c
      where n.id = c.id
      returning n.id, n.user_id, n.event_type, n.payload, n.attempt_count
    ), claimed as (
      select updated.id, u.telegram_user_id, u.locale, updated.event_type, updated.payload, updated.attempt_count
      from updated inner join users u on u.id = updated.user_id
    )
    select
      coalesce(jsonb_agg(to_jsonb(claimed) order by claimed.id)
        filter (where claimed.id is not null), '[]'::jsonb) as claimed,
      (select count(*)::int from customer_notification_outbox
        where status in ('pending', 'sending')) as pending
    from claimed
  `)
  const batchRow = batch.rows[0]
  const claimed = Array.isArray(batchRow?.claimed) ? batchRow.claimed : []
  if (claimed.length === 0) {
    return { sent: 0, pending: Number(batchRow?.pending ?? 0) }
  }
  const transport = createTelegramClient(env)
  let sent = 0
  for (const row of claimed) {
    try {
      const parsed = parseCustomerNotification(row.event_type, row.payload)
      if (!parsed) throw new TelegramClientError('configuration', 'Notification payload is invalid.')
      const locale = row.locale === 'en' || row.locale === 'fr' ? row.locale : 'ar'
      const rendered = renderNotification(parsed.payload, locale)
      await transport.sendMessage(row.telegram_user_id, rendered.text, { replyMarkup: rendered.replyMarkup })
      await db.update(customerNotificationOutbox).set({ status: 'sent', sentAt: new Date(), lockedAt: null }).where(eq(customerNotificationOutbox.id, row.id))
      sent += 1
    } catch (error) {
      const ambiguous = !(error instanceof TelegramClientError)
        || error.kind === 'network' || error.kind === 'invalid_response'
      const retryable = error instanceof TelegramClientError
        && error.kind === 'http' && (error.httpStatus === 429 || (error.httpStatus ?? 0) >= 500)
      const terminal = !ambiguous && (!retryable || row.attempt_count >= 8)
      await db.update(customerNotificationOutbox).set({
        status: ambiguous ? 'manual_review' : terminal ? 'failed' : 'pending',
        lockedAt: null,
        availableAt: new Date(Date.now() + Math.min(60, 2 ** row.attempt_count) * 60_000),
        lastError: ambiguous ? 'delivery_ambiguous' : retryable ? 'delivery_retryable' : 'delivery_terminal',
      }).where(eq(customerNotificationOutbox.id, row.id))
    }
  }
  const [pending] = await db.select({ count: sql<number>`count(*)::int` }).from(customerNotificationOutbox).where(or(eq(customerNotificationOutbox.status, 'pending'), eq(customerNotificationOutbox.status, 'sending')))
  return { sent, pending: pending?.count ?? 0 }
}
