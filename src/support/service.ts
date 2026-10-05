import { eq, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  supportDeliveryOutbox,
  supportTickets,
} from '../db/schema'
import { normalizeCustomerLocale, t, type CustomerLocale } from '../i18n/customer'
import {
  createTelegramClient,
  TelegramClientError,
  type TelegramEnv,
} from '../telegram/client'
import type { TelegramChatMember } from '../telegram/types'
import type { TelegramForumTopic, TelegramMessage } from '../telegram/types'

export const SUPPORT_CATEGORIES = ['order', 'cashback', 'withdrawal', 'other'] as const
export type SupportCategory = typeof SUPPORT_CATEGORIES[number]

export interface SupportEnv extends DatabaseEnv, TelegramEnv {
  TELEGRAM_SUPPORT_CHAT_ID?: string
}

export interface SupportDeliveryTransport {
  createForumTopic(chatId: string, name: string): Promise<TelegramForumTopic>
  sendMessage(
    chatId: string,
    text: string,
    options?: { messageThreadId?: number },
  ): Promise<TelegramMessage>
}

type SupportDelivery = {
  id: number
  ticket_id: number
  message_id: number | null
  delivery_type: 'create_topic' | 'customer_to_staff' | 'staff_to_customer' | 'closed_to_customer'
  attempt_count: number
  topic_thread_id: number | null
  topic_state: string
  category: SupportCategory
  locale: string
  telegram_user_id: string
  body: string | null
}

export function isSupportCategory(value: string): value is SupportCategory {
  return (SUPPORT_CATEGORIES as readonly string[]).includes(value)
}

function cleanMessage(value: string): string {
  const normalized = value.trim()
  if (normalized.length < 1 || normalized.length > 3000) {
    throw new Error('Support messages must contain between 1 and 3000 characters.')
  }
  return normalized
}

function requireSupportChatId(env: SupportEnv): string {
  const value = env.TELEGRAM_SUPPORT_CHAT_ID?.trim()
  if (!value || !/^-?\d+$/.test(value)) {
    throw new TelegramClientError(
      'configuration',
      'TELEGRAM_SUPPORT_CHAT_ID is missing or invalid.',
    )
  }
  return value
}

export async function saveSupportDraft(
  userId: number,
  category: SupportCategory,
  env: DatabaseEnv,
): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !isSupportCategory(category)) {
    throw new Error('A valid support draft is required.')
  }
  const db = createDatabase(env)
  await db.execute(sql`
    insert into public.support_drafts(user_id, category, expires_at, created_at)
    values (${userId}, ${category}, now() + interval '30 minutes', now())
    on conflict (user_id) do update set
      category = excluded.category,
      expires_at = excluded.expires_at,
      created_at = excluded.created_at
  `)
}

export async function cancelSupportDraft(userId: number, env: DatabaseEnv): Promise<void> {
  const db = createDatabase(env)
  await db.execute(sql`delete from public.support_drafts where user_id = ${userId}`)
}

export async function getSupportConversationState(
  userId: number,
  env: DatabaseEnv,
): Promise<{ hasDraft: boolean; activeTicketId: number | null; waitingCustomer: boolean }> {
  const db = createDatabase(env)
  const result = await db.execute<{ has_draft: boolean; active_ticket_id: number | null; waiting_customer: boolean }>(sql`
    select
      exists(select 1 from public.support_drafts where user_id = ${userId} and expires_at > now()) as has_draft,
      (select id from public.support_tickets where user_id = ${userId} and status <> 'closed' order by id desc limit 1) as active_ticket_id,
      exists(select 1 from public.support_tickets where user_id = ${userId} and status = 'waiting_customer') as waiting_customer
  `)
  const row = result.rows[0]
  return {
    hasDraft: row?.has_draft === true,
    activeTicketId: row?.active_ticket_id ?? null,
    waitingCustomer: row?.waiting_customer === true,
  }
}

export async function recordCustomerSupportMessage(
  input: { userId: number; locale: CustomerLocale; sourceMessageId: number; body: string },
  env: DatabaseEnv,
): Promise<{ ticketId: number; created: boolean; recorded: boolean }> {
  const body = cleanMessage(input.body)
  if (!Number.isSafeInteger(input.sourceMessageId) || input.sourceMessageId <= 0) {
    throw new Error('A valid Telegram source message is required.')
  }
  const db = createDatabase(env)
  const result = await db.execute<{ ticket_id: number; created: boolean; recorded: boolean }>(sql`
    with valid_draft as (
      select category from public.support_drafts
      where user_id = ${input.userId} and expires_at > now()
    ), existing_ticket as (
      select id from public.support_tickets
      where user_id = ${input.userId} and status <> 'closed'
      order by id desc limit 1
    ), inserted_ticket as (
      insert into public.support_tickets(user_id, category, status, locale)
      select ${input.userId}, d.category, 'waiting_staff', ${input.locale}
      from valid_draft d where not exists (select 1 from existing_ticket)
      returning id
    ), target_ticket as (
      select id, false as created from existing_ticket
      union all select id, true as created from inserted_ticket
      limit 1
    ), inserted_message as (
      insert into public.support_ticket_messages(ticket_id, direction, source_message_id, body)
      select id, 'customer_to_staff', ${input.sourceMessageId}, ${body} from target_ticket
      on conflict (ticket_id, direction, source_message_id) do nothing
      returning id, ticket_id
    ), existing_message as (
      select m.id, m.ticket_id from public.support_ticket_messages m
      join target_ticket t on t.id = m.ticket_id
      where m.direction = 'customer_to_staff' and m.source_message_id = ${input.sourceMessageId}
    ), selected_message as (
      select id, ticket_id, true as recorded from inserted_message
      union all select id, ticket_id, false as recorded from existing_message
      limit 1
    ), topic_delivery as (
      insert into public.support_delivery_outbox(ticket_id, delivery_type, dedupe_key)
      select id, 'create_topic', 'support_topic:' || id::text from inserted_ticket
      on conflict (dedupe_key) do nothing
    ), message_delivery as (
      insert into public.support_delivery_outbox(ticket_id, message_id, delivery_type, dedupe_key)
      select ticket_id, id, 'customer_to_staff', 'support_message:customer:' || id::text
      from selected_message
      on conflict (dedupe_key) do nothing
    ), cleared_draft as (
      delete from public.support_drafts where user_id = ${input.userId}
    ), updated_ticket as (
      update public.support_tickets t set status = 'waiting_staff', updated_at = now()
      from target_ticket target where t.id = target.id and t.status <> 'closed'
    )
    select t.id as ticket_id, t.created, coalesce(m.recorded, false) as recorded
    from target_ticket t left join selected_message m on m.ticket_id = t.id
  `)
  const row = result.rows[0]
  if (!row) throw new Error('No active support draft or ticket is available.')
  return { ticketId: row.ticket_id, created: row.created, recorded: row.recorded }
}

export async function recordStaffSupportMessage(
  input: { topicThreadId: number; sourceMessageId: number; body: string },
  env: DatabaseEnv,
): Promise<{ ticketId: number; recorded: boolean } | null> {
  const body = cleanMessage(input.body)
  const db = createDatabase(env)
  const result = await db.execute<{ ticket_id: number; recorded: boolean }>(sql`
    with ticket as (
      select id from public.support_tickets
      where topic_thread_id = ${input.topicThreadId} and topic_state = 'ready' and status <> 'closed'
      limit 1
    ), inserted_message as (
      insert into public.support_ticket_messages(ticket_id, direction, source_message_id, body)
      select id, 'staff_to_customer', ${input.sourceMessageId}, ${body} from ticket
      on conflict (ticket_id, direction, source_message_id) do nothing
      returning id, ticket_id
    ), existing_message as (
      select m.id, m.ticket_id from public.support_ticket_messages m
      join ticket t on t.id = m.ticket_id
      where m.direction = 'staff_to_customer' and m.source_message_id = ${input.sourceMessageId}
    ), selected_message as (
      select id, ticket_id, true as recorded from inserted_message
      union all select id, ticket_id, false as recorded from existing_message
      limit 1
    ), delivery as (
      insert into public.support_delivery_outbox(ticket_id, message_id, delivery_type, dedupe_key)
      select ticket_id, id, 'staff_to_customer', 'support_message:staff:' || id::text
      from selected_message
      on conflict (dedupe_key) do nothing
    ), updated as (
      update public.support_tickets t set status = 'waiting_customer', updated_at = now()
      from ticket where t.id = ticket.id
    )
    select ticket_id, recorded from selected_message
  `)
  const row = result.rows[0]
  return row ? { ticketId: row.ticket_id, recorded: row.recorded } : null
}

export async function closeSupportTicket(
  topicThreadId: number,
  sourceMessageId: number,
  env: DatabaseEnv,
): Promise<number | null> {
  const db = createDatabase(env)
  const result = await db.execute<{ id: number }>(sql`
    with closed as (
      update public.support_tickets set status = 'closed', closed_at = now(), updated_at = now()
      where topic_thread_id = ${topicThreadId} and status <> 'closed'
      returning id
    ), delivery as (
      insert into public.support_delivery_outbox(ticket_id, delivery_type, dedupe_key)
      select id, 'closed_to_customer', 'support_closed:' || id::text || ':' || ${sourceMessageId}::text
      from closed on conflict (dedupe_key) do nothing
    )
    select id from closed
  `)
  return result.rows[0]?.id ?? null
}

export type CustomerSupportTicketStatus = 'open' | 'waiting_customer' | 'waiting_staff' | 'closed'

export interface CustomerSupportTicketSummary {
  reference: string
  category: SupportCategory
  status: CustomerSupportTicketStatus
  createdAt: string
  updatedAt: string
}

export interface CustomerSupportMessage {
  direction: 'customer' | 'staff'
  body: string
  createdAt: string
}

function normalizeWebReference(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)) {
    throw new Error('Support reference is invalid.')
  }
  return normalized
}

function normalizeWebMessageReference(value: string): string {
  const normalized = value.trim()
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(normalized)) {
    throw new Error('Support idempotency reference is invalid.')
  }
  return `web:${normalized}`
}

function isoTimestamp(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(parsed.getTime())) throw new Error('Support timestamp is invalid.')
  return parsed.toISOString()
}

export async function listCustomerSupportTickets(
  userId: number,
  env: DatabaseEnv,
): Promise<CustomerSupportTicketSummary[]> {
  const db = createDatabase(env)
  const result = await db.execute<{
    web_reference: string; category: SupportCategory; status: CustomerSupportTicketStatus
    created_at: Date | string; updated_at: Date | string
  }>(sql`
    select web_reference::text, category, status, created_at, updated_at
    from public.support_tickets
    where user_id = ${userId}
    order by updated_at desc, id desc
    limit 50
  `)
  return result.rows.map((row) => ({
    reference: row.web_reference,
    category: row.category,
    status: row.status,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  }))
}

export async function getCustomerSupportTicket(
  userId: number,
  reference: string,
  env: DatabaseEnv,
): Promise<{ ticket: CustomerSupportTicketSummary; messages: CustomerSupportMessage[] } | null> {
  const webReference = normalizeWebReference(reference)
  const db = createDatabase(env)
  const ticketResult = await db.execute<{
    id: number; web_reference: string; category: SupportCategory; status: CustomerSupportTicketStatus
    created_at: Date | string; updated_at: Date | string
  }>(sql`
    select id, web_reference::text, category, status, created_at, updated_at
    from public.support_tickets
    where user_id = ${userId} and web_reference = ${webReference}::uuid
    limit 1
  `)
  const row = ticketResult.rows[0]
  if (!row) return null
  const messages = await db.execute<{
    direction: 'customer_to_staff' | 'staff_to_customer'; body: string; created_at: Date | string
  }>(sql`
    select direction, body, created_at
    from public.support_ticket_messages
    where ticket_id = ${row.id}
    order by id asc
    limit 200
  `)
  return {
    ticket: {
      reference: row.web_reference,
      category: row.category,
      status: row.status,
      createdAt: isoTimestamp(row.created_at),
      updatedAt: isoTimestamp(row.updated_at),
    },
    messages: messages.rows.map((message) => ({
      direction: message.direction === 'staff_to_customer' ? 'staff' : 'customer',
      body: message.body,
      createdAt: isoTimestamp(message.created_at),
    })),
  }
}

export async function createCustomerWebSupportTicket(
  input: {
    userId: number
    locale: CustomerLocale
    category: SupportCategory
    body: string
    idempotencyKey: string
  },
  env: DatabaseEnv,
): Promise<{ reference: string; created: boolean }> {
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0 || !isSupportCategory(input.category)) {
    throw new Error('Support ticket input is invalid.')
  }
  const body = cleanMessage(input.body)
  const sourceReference = normalizeWebMessageReference(input.idempotencyKey)
  const db = createDatabase(env)
  const result = await db.execute<{ web_reference: string; created: boolean }>(sql`
    with user_lock as materialized (
      select pg_advisory_xact_lock(hashtextextended('support-user:' || ${input.userId}::text, 0))
    ), existing_message as (
      select t.web_reference
      from public.support_ticket_messages m
      join public.support_tickets t on t.id = m.ticket_id
      cross join user_lock
      where t.user_id = ${input.userId}
        and m.direction = 'customer_to_staff'
        and m.source_reference = ${sourceReference}
      limit 1
    ), inserted_ticket as (
      insert into public.support_tickets(user_id, category, status, locale)
      select ${input.userId}, ${input.category}, 'waiting_staff', ${input.locale}
      from user_lock
      where not exists (select 1 from existing_message)
        and not exists (
          select 1 from public.support_tickets
          where user_id = ${input.userId} and status <> 'closed'
        )
      returning id, web_reference
    ), inserted_message as (
      insert into public.support_ticket_messages(
        ticket_id, direction, source_message_id, source_reference, body
      )
      select id, 'customer_to_staff', null, ${sourceReference}, ${body}
      from inserted_ticket
      on conflict (ticket_id, direction, source_reference) where source_reference is not null
      do nothing
      returning id, ticket_id
    ), topic_delivery as (
      insert into public.support_delivery_outbox(ticket_id, delivery_type, dedupe_key)
      select id, 'create_topic', 'support_topic:' || id::text from inserted_ticket
      on conflict (dedupe_key) do nothing
    ), message_delivery as (
      insert into public.support_delivery_outbox(ticket_id, message_id, delivery_type, dedupe_key)
      select ticket_id, id, 'customer_to_staff', 'support_message:customer:' || id::text
      from inserted_message on conflict (dedupe_key) do nothing
    )
    select web_reference::text, true as created from inserted_ticket
    union all
    select web_reference::text, false as created from existing_message
    limit 1
  `)
  const row = result.rows[0]
  if (!row) throw new Error('An active support ticket already exists.')
  return { reference: row.web_reference, created: row.created }
}

export async function recordCustomerWebSupportReply(
  input: { userId: number; reference: string; body: string; idempotencyKey: string },
  env: DatabaseEnv,
): Promise<{ recorded: boolean }> {
  const webReference = normalizeWebReference(input.reference)
  const sourceReference = normalizeWebMessageReference(input.idempotencyKey)
  const body = cleanMessage(input.body)
  const db = createDatabase(env)
  const result = await db.execute<{ recorded: boolean }>(sql`
    with user_lock as materialized (
      select pg_advisory_xact_lock(hashtextextended('support-web-user:' || ${input.userId}::text, 0))
    ), ticket as materialized (
      select t.id from public.support_tickets t
      cross join user_lock
      where t.user_id = ${input.userId}
        and t.web_reference = ${webReference}::uuid
        and t.status <> 'closed'
      limit 1
    ), existing_message as materialized (
      select m.id, m.ticket_id
      from public.support_ticket_messages m
      join ticket t on t.id = m.ticket_id
      where m.direction = 'customer_to_staff'
        and m.source_reference = ${sourceReference}
      limit 1
    ), inserted_message as (
      insert into public.support_ticket_messages(
        ticket_id, direction, source_message_id, source_reference, body
      )
      select t.id, 'customer_to_staff', null, ${sourceReference}, ${body}
      from ticket t
      where not exists (select 1 from existing_message)
        and (
          select count(*) from public.support_ticket_messages recent
          where recent.ticket_id = t.id
            and recent.direction = 'customer_to_staff'
            and recent.created_at >= now() - interval '1 minute'
        ) < 10
      on conflict (ticket_id, direction, source_reference) where source_reference is not null
      do nothing
      returning id, ticket_id
    ), selected_message as (
      select id, ticket_id, true as recorded from inserted_message
      union all select id, ticket_id, false as recorded from existing_message
      limit 1
    ), delivery as (
      insert into public.support_delivery_outbox(ticket_id, message_id, delivery_type, dedupe_key)
      select ticket_id, id, 'customer_to_staff', 'support_message:customer:' || id::text
      from selected_message on conflict (dedupe_key) do nothing
    ), updated as (
      update public.support_tickets t set status = 'waiting_staff', updated_at = now()
      from ticket where t.id = ticket.id
    )
    select recorded from selected_message
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Support ticket is unavailable or closed.')
  return { recorded: row.recorded }
}

export function isSupportStaff(member: TelegramChatMember): boolean {
  return member.status === 'creator' || member.status === 'administrator'
}

function categoryLabel(category: SupportCategory): string {
  if (category === 'order') return 'Order'
  if (category === 'cashback') return 'Cashback'
  if (category === 'withdrawal') return 'Withdrawal'
  return 'General'
}

function topicName(ticketId: number, category: SupportCategory): string {
  return `\ud83c\udfab #${ticketId} | ${categoryLabel(category)}`
}

function staffMessage(row: SupportDelivery): string {
  return [
    `\ud83c\udfab Ticket #${row.ticket_id}`,
    '',
    `Category: ${categoryLabel(row.category)}`,
    `Language: ${normalizeCustomerLocale(row.locale)}`,
    '',
    'Message:',
    row.body ?? '',
  ].join('\n')
}

function safeErrorCategory(error: unknown): string {
  return error instanceof TelegramClientError ? `telegram_${error.kind}` : 'unexpected'
}

function isAmbiguousDeliveryError(error: unknown): boolean {
  return !(error instanceof TelegramClientError)
    || error.kind === 'network'
    || error.kind === 'invalid_response'
}

async function claimSupportDeliveries(env: DatabaseEnv, limit: number): Promise<SupportDelivery[]> {
  const db = createDatabase(env)
  const result = await db.execute<{ claimed: SupportDelivery[] }>(sql`
    with candidates as (
      select o.id from public.support_delivery_outbox o
      join public.support_tickets t on t.id = o.ticket_id
      where o.status = 'pending' and o.available_at <= now()
        and (o.delivery_type = 'create_topic' or t.topic_state = 'ready')
      order by o.id
      limit ${Math.min(Math.max(limit, 1), 25)}
      for update of o skip locked
    ), claimed as (
      update public.support_delivery_outbox o
      set status = 'sending', locked_at = now(), attempt_count = o.attempt_count + 1
      from candidates c where o.id = c.id
      returning o.*
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'ticket_id', c.ticket_id, 'message_id', c.message_id,
      'delivery_type', c.delivery_type, 'attempt_count', c.attempt_count,
      'topic_thread_id', t.topic_thread_id, 'topic_state', t.topic_state,
      'category', t.category, 'locale', t.locale,
      'telegram_user_id', u.telegram_user_id, 'body', m.body
    ) order by c.id), '[]'::jsonb) as claimed
    from claimed c
    join public.support_tickets t on t.id = c.ticket_id
    join public.users u on u.id = t.user_id
    left join public.support_ticket_messages m on m.id = c.message_id
  `)
  return Array.isArray(result.rows[0]?.claimed) ? result.rows[0].claimed : []
}

export async function deliverSupportOutbox(
  env: SupportEnv,
  limit = 10,
  transport?: SupportDeliveryTransport,
): Promise<{ sent: number; manualReview: number }> {
  const db = createDatabase(env)
  const supportChatId = requireSupportChatId(env)
  const telegram = transport ?? createTelegramClient(env)
  let sent = 0
  let manualReview = 0

  // Two bounded passes let a newly-created topic unlock its first queued
  // customer message without creating a polling loop.
  for (let pass = 0; pass < 2; pass += 1) {
    const claimed = await claimSupportDeliveries(env, Math.max(1, limit - sent))
    if (claimed.length === 0) break
    for (const row of claimed) {
      let deliveryAttempted = false
      let deliveryResultReceived = false
      try {
        let destinationMessageId: number | null = null
        if (row.delivery_type === 'create_topic') {
          await db.update(supportTickets).set({ topicState: 'provisioning' })
            .where(eq(supportTickets.id, row.ticket_id))
          deliveryAttempted = true
          const topic = await telegram.createForumTopic(
            supportChatId,
            topicName(row.ticket_id, row.category),
          )
          deliveryResultReceived = true
          if (!Number.isSafeInteger(topic.message_thread_id) || topic.message_thread_id <= 0) {
            throw new TelegramClientError('invalid_response', 'Telegram returned an invalid support topic.')
          }
          await db.update(supportTickets).set({
            topicThreadId: topic.message_thread_id,
            topicState: 'ready',
            updatedAt: new Date(),
          }).where(eq(supportTickets.id, row.ticket_id))
        } else if (row.delivery_type === 'customer_to_staff') {
          if (!row.topic_thread_id) throw new Error('Support topic mapping is unavailable.')
          deliveryAttempted = true
          const message = await telegram.sendMessage(supportChatId, staffMessage(row), {
            messageThreadId: row.topic_thread_id,
          })
          deliveryResultReceived = true
          destinationMessageId = message.message_id
        } else {
          const locale = normalizeCustomerLocale(row.locale)
          const text = row.delivery_type === 'closed_to_customer'
            ? t(locale, 'support.closed')
            : t(locale, 'support.staff_reply', { message: row.body ?? '' })
          deliveryAttempted = true
          const message = await telegram.sendMessage(row.telegram_user_id, text)
          deliveryResultReceived = true
          destinationMessageId = message.message_id
        }
        await db.update(supportDeliveryOutbox).set({
          status: 'sent', sentAt: new Date(), lockedAt: null,
          destinationMessageId, lastErrorCategory: null,
        }).where(eq(supportDeliveryOutbox.id, row.id))
        sent += 1
      } catch (error) {
        const category = safeErrorCategory(error)
        const ambiguousDelivery = deliveryAttempted
          && (deliveryResultReceived || isAmbiguousDeliveryError(error))
        const terminal = row.attempt_count >= 8
        const status = ambiguousDelivery ? 'manual_review' : terminal ? 'failed' : 'pending'
        if (ambiguousDelivery && row.delivery_type === 'create_topic') {
          await db.update(supportTickets).set({ topicState: 'manual_review' })
            .where(eq(supportTickets.id, row.ticket_id))
        } else if (row.delivery_type === 'create_topic') {
          await db.update(supportTickets).set({ topicState: terminal ? 'failed' : 'pending' })
            .where(eq(supportTickets.id, row.ticket_id))
        }
        await db.update(supportDeliveryOutbox).set({
          status,
          availableAt: new Date(Date.now() + Math.min(60, 2 ** row.attempt_count) * 60_000),
          lockedAt: null,
          lastErrorCategory: category,
        }).where(eq(supportDeliveryOutbox.id, row.id))
        if (ambiguousDelivery) manualReview += 1
        console.error('Support delivery failed.', {
          delivery: row.delivery_type,
          error_category: category,
          manual_review: ambiguousDelivery,
          terminal,
        })
      }
    }
  }
  return { sent, manualReview }
}
