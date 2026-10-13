import { eq, or, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  cashbackClaims,
  cashbackItems,
  customerNotificationOutbox,
  fundingBatchItems,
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
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.telegramUserId, telegramUserId)).limit(1)
  return user ? enqueueCustomerNotification({ ...input, userId: user.id }, env) : false
}

function orderSuffix(orderId: string): string {
  return orderId.slice(-4)
}

async function claimNotificationContext(claimId: number, env: DatabaseEnv) {
  const db = createDatabase(env)
  const [claim] = await db
    .select({
      claimId: cashbackClaims.id,
      userId: cashbackClaims.userId,
      orderId: cashbackClaims.orderId,
    })
    .from(cashbackClaims)
    .where(eq(cashbackClaims.id, claimId))
    .limit(1)
  return claim ?? null
}

export async function enqueueOrderDetectedNotification(
  claimId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const claim = await claimNotificationContext(claimId, env)
  if (!claim) return false
  const db = createDatabase(env)
  const [pending] = await db
    .select({ amount: sql<string>`coalesce(sum(${cashbackItems.cashbackAmount}), 0)::text` })
    .from(cashbackItems)
    .where(eq(cashbackItems.claimId, claimId))
  const amount = pending?.amount && pending.amount !== '0' ? pending.amount : undefined
  return enqueueCustomerNotification({
    userId: claim.userId,
    eventType: 'order_detected',
    dedupeKey: `order_detected:${claimId}`,
    payload: { kind: 'order_detected', orderSuffix: orderSuffix(claim.orderId), ...(amount ? { amount } : {}) },
  }, env)
}

export async function enqueueOrderSettlementNotification(
  claimId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const claim = await claimNotificationContext(claimId, env)
  if (!claim) return false
  const db = createDatabase(env)
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(${cashbackItems.cashbackAmount}) filter (where ${cashbackItems.state} = 'settled_waiting_withdrawal'), 0)::text`,
      count: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) filter (where ${cashbackItems.state} = 'pending')::int`,
    })
    .from(cashbackItems)
    .where(eq(cashbackItems.claimId, claimId))
  if (!row || row.count < 1 || row.amount === '0' || row.pending > 0) return false
  return enqueueCustomerNotification({
    userId: claim.userId,
    eventType: 'order_settled',
    dedupeKey: `order_settled:${claimId}`,
    payload: { kind: 'settled', orderSuffix: orderSuffix(claim.orderId), amount: row.amount },
  }, env)
}

export async function enqueueOrderAvailableNotification(
  claimId: number,
  fundingBatchId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const claim = await claimNotificationContext(claimId, env)
  if (!claim) return false
  const db = createDatabase(env)
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(${cashbackItems.cashbackAmount}), 0)::text`,
      count: sql<number>`count(*)::int`,
    })
    .from(cashbackItems)
    .innerJoin(fundingBatchItems, eq(fundingBatchItems.cashbackItemId, cashbackItems.id))
    .where(sql`${cashbackItems.claimId} = ${claimId} and ${fundingBatchItems.fundingBatchId} = ${fundingBatchId}`)
  if (!row || row.count < 1 || row.amount === '0') return false
  const [remaining] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(cashbackItems)
    .where(sql`${cashbackItems.claimId} = ${claimId} and ${cashbackItems.state} in ('pending','settled_waiting_withdrawal')`)
  return enqueueCustomerNotification({
    userId: claim.userId,
    eventType: 'cashback_available',
    dedupeKey: `cashback_available:${claimId}:${fundingBatchId}`,
    payload: { kind: 'available', orderSuffix: orderSuffix(claim.orderId), amount: row.amount, partial: (remaining?.count ?? 0) > 0 },
  }, env)
}

export async function enqueueOrderExpiredNotification(
  claimId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const claim = await claimNotificationContext(claimId, env)
  if (!claim) return false
  return enqueueCustomerNotification({
    userId: claim.userId,
    eventType: 'order_expired',
    dedupeKey: `order_expired:${claimId}`,
    payload: { kind: 'expired', orderSuffix: orderSuffix(claim.orderId) },
  }, env)
}

export async function enqueueOrderInvalidNotification(
  claimId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const claim = await claimNotificationContext(claimId, env)
  if (!claim) return false
  const db = createDatabase(env)
  const [row] = await db.select({
    total: sql<number>`count(*)::int`,
    invalid: sql<number>`count(*) filter (where ${cashbackItems.state} in ('cancelled','reversed'))::int`,
  }).from(cashbackItems).where(eq(cashbackItems.claimId, claimId))
  if (!row || row.total === 0 || row.total !== row.invalid) return false
  return enqueueCustomerNotification({
    userId: claim.userId,
    eventType: 'order_invalid',
    dedupeKey: `order_invalid:${claimId}`,
    payload: { kind: 'invalid', orderSuffix: orderSuffix(claim.orderId) },
  }, env)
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
      from users u where u.id=n.user_id and u.telegram_user_id is null
        and n.status in ('pending','sending') returning n.id
    ), candidates as (
      select n.id from customer_notification_outbox n join users u on u.id=n.user_id
      where u.telegram_user_id is not null and ((n.status = 'pending' and n.available_at <= now())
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
