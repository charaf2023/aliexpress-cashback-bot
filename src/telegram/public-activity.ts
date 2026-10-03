import { eq, sql } from 'drizzle-orm'
import { formatUsdForDisplay } from '../cashback/balance'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { publicActivityOutbox } from '../db/schema'
import {
  createTelegramClient,
  TelegramClientError,
  type TelegramEnv,
} from './client'

export interface PublicActivityEnv extends DatabaseEnv, TelegramEnv {
  TELEGRAM_ACTIVITY_CHANNEL_ID?: string
}

type PublicActivityEvent = {
  id: number
  event_type: 'cashback' | 'withdrawal'
  amount_usd: string
  country_code: string | null
  attempt_count: number
}

function requireActivityChatId(env: PublicActivityEnv): string {
  const value = env.TELEGRAM_ACTIVITY_CHANNEL_ID?.trim()
  if (!value || !/^-?\d+$/.test(value)) {
    throw new TelegramClientError(
      'configuration',
      'TELEGRAM_ACTIVITY_CHANNEL_ID is missing or invalid.',
    )
  }
  return value
}

export function renderPublicActivity(event: Pick<PublicActivityEvent, 'event_type' | 'amount_usd' | 'country_code'>): string {
  const title = event.event_type === 'cashback'
    ? '\u2728 \u0643\u0627\u0634 \u0628\u0627\u0643 \u062c\u062f\u064a\u062f'
    : '\ud83d\udcb8 \u0633\u062d\u0628 \u0643\u0627\u0634 \u0628\u0627\u0643 \u062c\u062f\u064a\u062f'
  const lines = [title, `\ud83d\udcb0 $${formatUsdForDisplay(event.amount_usd)}`]
  if (event.country_code === 'DZ') lines.push('\ud83c\udde9\ud83c\uddff \u0627\u0644\u062c\u0632\u0627\u0626\u0631')
  return lines.join('\n')
}

function safeErrorCategory(error: unknown): string {
  return error instanceof TelegramClientError ? `telegram_${error.kind}` : 'unexpected'
}

function isAmbiguousDeliveryError(error: unknown): boolean {
  return !(error instanceof TelegramClientError)
    || error.kind === 'network'
    || error.kind === 'invalid_response'
}

export async function deliverPublicActivity(
  env: PublicActivityEnv,
  limit = 10,
): Promise<{ sent: number; pending: number; manualReview: number }> {
  const db = createDatabase(env)
  const batch = await db.execute<{ claimed: PublicActivityEvent[] }>(sql`
    with candidates as (
      select id from public.public_activity_outbox
      where status = 'pending' and available_at <= now()
      order by id
      limit ${Math.min(Math.max(limit, 1), 25)}
      for update skip locked
    ), claimed as (
      update public.public_activity_outbox a
      set status = 'sending', locked_at = now(), attempt_count = a.attempt_count + 1
      from candidates c
      where a.id = c.id
      returning a.id, a.event_type, a.amount_usd::text, a.country_code, a.attempt_count
    )
    select coalesce(jsonb_agg(to_jsonb(claimed) order by claimed.id)
      filter (where claimed.id is not null), '[]'::jsonb) as claimed
    from claimed
  `)
  const row = batch.rows[0]
  const claimed = Array.isArray(row?.claimed) ? row.claimed : []
  if (claimed.length === 0) return { sent: 0, pending: 0, manualReview: 0 }

  const channelId = requireActivityChatId(env)
  const telegram = createTelegramClient(env)
  let sent = 0
  let pending = 0
  let manualReview = 0
  for (const event of claimed) {
    let deliveryAttempted = false
    let deliveryResultReceived = false
    try {
      deliveryAttempted = true
      await telegram.sendMessage(channelId, renderPublicActivity(event))
      deliveryResultReceived = true
      await db.update(publicActivityOutbox).set({
        status: 'sent',
        sentAt: new Date(),
        lockedAt: null,
        lastErrorCategory: null,
      }).where(eq(publicActivityOutbox.id, event.id))
      sent += 1
    } catch (error) {
      const category = safeErrorCategory(error)
      const ambiguous = deliveryAttempted
        && (deliveryResultReceived || isAmbiguousDeliveryError(error))
      const terminal = event.attempt_count >= 8
      await db.update(publicActivityOutbox).set({
        status: ambiguous ? 'manual_review' : terminal ? 'failed' : 'pending',
        availableAt: new Date(Date.now() + Math.min(60, 2 ** event.attempt_count) * 60_000),
        lockedAt: null,
        lastErrorCategory: category,
      }).where(eq(publicActivityOutbox.id, event.id))
      console.error('Public activity delivery failed.', {
        delivery: 'public_activity',
        error_category: category,
        manual_review: ambiguous,
        terminal,
      })
      if (ambiguous) manualReview += 1
      else if (!terminal) pending += 1
    }
  }
  return { sent, pending, manualReview }
}
