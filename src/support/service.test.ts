import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, update } = vi.hoisted(() => ({ execute: vi.fn(), update: vi.fn() }))
vi.mock('../db/client', () => ({ createDatabase: () => ({ execute, update }) }))

import {
  createCustomerWebSupportTicket,
  deliverSupportOutbox,
  isSupportStaff,
  recordCustomerSupportMessage,
  recordCustomerWebSupportReply,
  recordStaffSupportMessage,
} from './service'
import { TelegramClientError } from '../telegram/client'

const env = {
  DATABASE_URL: 'unused',
  TELEGRAM_BOT_TOKEN: 'unused',
  TELEGRAM_SUPPORT_CHAT_ID: '-100456',
}

beforeEach(() => {
  execute.mockReset()
  update.mockReset().mockReturnValue({ set: () => ({ where: async () => [] }) })
})

describe('durable support relay', () => {
  it('accepts only Telegram creator/administrator staff authority', () => {
    expect(isSupportStaff({ status: 'creator' })).toBe(true)
    expect(isSupportStaff({ status: 'administrator' })).toBe(true)
    expect(isSupportStaff({ status: 'member' })).toBe(false)
    expect(isSupportStaff({ status: 'restricted' })).toBe(false)
  })

  it('returns deterministic ticket/message replay outcomes', async () => {
    execute.mockResolvedValueOnce({ rows: [{ ticket_id: 1042, created: true, recorded: true }] })
    await expect(recordCustomerSupportMessage({
      userId: 7, locale: 'ar', sourceMessageId: 81, body: 'Order help',
    }, env)).resolves.toEqual({ ticketId: 1042, created: true, recorded: true })

    execute.mockResolvedValueOnce({ rows: [{ result_code: 'duplicate', ticket_reference: '10000000-0000-4000-8000-000000000001' }] })
    await expect(recordStaffSupportMessage({
      topicThreadId: 501, sourceMessageId: 92, body: 'Please send a masked reference.',
      operatorReference: 'telegram:700',
    }, env)).resolves.toEqual({ ticketId: 501, recorded: false })
  })

  it('routes Web-created tickets into the same durable Telegram topic outbox', async () => {
    execute.mockResolvedValueOnce({ rows: [{ web_reference: '10000000-0000-4000-8000-000000000001', created: true }] })
    await expect(createCustomerWebSupportTicket({
      userId: 7, locale: 'ar', category: 'order', body: 'Order help', idempotencyKey: 'web_support_key_01',
    }, env)).resolves.toEqual({ reference: '10000000-0000-4000-8000-000000000001', created: true })
    const source = readFileSync('src/support/service.ts', 'utf8')
    expect(source).toContain("'create_topic'")
    expect(source).toContain("'customer_to_staff'")
    expect(source).not.toContain('select topic_thread_id from public.support_tickets where web_reference')
  })

  it('serializes Web replies, preserves idempotent replay, and limits new bursts', async () => {
    execute.mockResolvedValueOnce({ rows: [{ recorded: true }] })
    await expect(recordCustomerWebSupportReply({
      userId: 7, reference: '10000000-0000-4000-8000-000000000001',
      body: 'Additional detail', idempotencyKey: 'web_support_reply_01',
    }, env)).resolves.toEqual({ recorded: true })
    const source = readFileSync('src/support/service.ts', 'utf8')
    expect(source).toContain("hashtextextended('support-web-user:'")
    expect(source).toContain("now() - interval '1 minute'")
    expect(source).toContain(') < 10')
    expect(source).toContain('existing_message as materialized')
  })

  it('creates a privacy-safe topic then relays to that exact topic', async () => {
    execute
      .mockResolvedValueOnce({ rows: [{ claimed: [{
        id: 1, ticket_id: 1042, message_id: null, delivery_type: 'create_topic',
        attempt_count: 1, topic_thread_id: null, topic_state: 'pending', category: 'order',
        locale: 'ar', telegram_user_id: 'private-customer', body: null,
      }] }] })
      .mockResolvedValueOnce({ rows: [{ claimed: [{
        id: 2, ticket_id: 1042, message_id: 8, delivery_type: 'customer_to_staff',
        attempt_count: 1, topic_thread_id: 501, topic_state: 'ready', category: 'order',
        locale: 'ar', telegram_user_id: 'private-customer', body: 'Need order help',
      }] }] })
    const transport = {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 501, name: 'safe' }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 99, chat: { id: -100456, type: 'supergroup' } }),
    }
    await expect(deliverSupportOutbox(env, 5, transport)).resolves.toEqual({ sent: 2, manualReview: 0 })
    expect(transport.createForumTopic).toHaveBeenCalledWith('-100456', '\ud83c\udfab #1042 | Order')
    expect(transport.createForumTopic.mock.calls[0][1]).not.toContain('private-customer')
    expect(transport.sendMessage).toHaveBeenCalledWith('-100456', expect.stringContaining('Ticket #1042'), { messageThreadId: 501 })
  })

  it('fails an ambiguous topic result to manual review instead of duplicating it', async () => {
    execute
      .mockResolvedValueOnce({ rows: [{ claimed: [{
        id: 3, ticket_id: 1043, message_id: null, delivery_type: 'create_topic',
        attempt_count: 1, topic_thread_id: null, topic_state: 'pending', category: 'other',
        locale: 'en', telegram_user_id: 'private-customer', body: null,
      }] }] })
      .mockResolvedValueOnce({ rows: [{ claimed: [] }] })
    const set = vi.fn(() => ({ where: async () => [] }))
    update.mockReturnValue({ set })
    const transport = {
      createForumTopic: vi.fn().mockRejectedValue(new TelegramClientError('network', 'private response')),
      sendMessage: vi.fn(),
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(deliverSupportOutbox(env, 5, transport)).resolves.toEqual({ sent: 0, manualReview: 1 })
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: 'manual_review' }))
    expect(error.mock.calls.flat().join(' ')).not.toContain('private response')
    error.mockRestore()
  })

  it('does not retry an ambiguous relayed-message outcome', async () => {
    execute
      .mockResolvedValueOnce({ rows: [{ claimed: [{
        id: 4, ticket_id: 1042, message_id: 8, delivery_type: 'customer_to_staff',
        attempt_count: 1, topic_thread_id: 501, topic_state: 'ready', category: 'order',
        locale: 'ar', telegram_user_id: 'private-customer', body: 'Need order help',
      }] }] })
      .mockResolvedValueOnce({ rows: [{ claimed: [] }] })
    const set = vi.fn(() => ({ where: async () => [] }))
    update.mockReturnValue({ set })
    const transport = {
      createForumTopic: vi.fn(),
      sendMessage: vi.fn().mockRejectedValue(new TelegramClientError('network', 'private response')),
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(deliverSupportOutbox(env, 5, transport)).resolves.toEqual({ sent: 0, manualReview: 1 })
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: 'manual_review' }))
    expect(error.mock.calls.flat().join(' ')).not.toContain('private response')
    error.mockRestore()
  })

  it('claims only pending support deliveries and quarantines stale ambiguous sends instead of duplicating them', async () => {
    execute.mockResolvedValueOnce({ rows: [{ claimed: [] }] })
    const transport = { createForumTopic: vi.fn(), sendMessage: vi.fn() }
    await deliverSupportOutbox(env, 5, transport)
    const query = readFileSync('src/support/service.ts', 'utf8')
    expect(query).toContain("where o.status = 'pending'")
    expect(query).toContain("set status = 'manual_review'")
    expect(query).toContain("where status = 'sending' and locked_at < now() - interval '10 minutes'")
    expect(query).not.toContain("or (o.status = 'sending'")
    expect(query).toContain("o.delivery_type in ('staff_to_customer','closed_to_customer') and o.status = 'pending'")
    expect(query).toContain("o.delivery_type not in ('staff_to_customer','closed_to_customer') or u.account_closed_at is null")
  })
})
