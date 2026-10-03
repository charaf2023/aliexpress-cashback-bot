import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, update, sendMessage, createTelegramClient } = vi.hoisted(() => {
  const send = vi.fn()
  return {
    execute: vi.fn(),
    update: vi.fn(),
    sendMessage: send,
    createTelegramClient: vi.fn(() => ({ sendMessage: send })),
  }
})

vi.mock('../db/client', () => ({ createDatabase: () => ({ execute, update }) }))
vi.mock('./client', async (importOriginal) => {
  const original = await importOriginal<typeof import('./client')>()
  return { ...original, createTelegramClient }
})

import { deliverPublicActivity, renderPublicActivity } from './public-activity'
import { TelegramClientError } from './client'

const env = {
  DATABASE_URL: 'unused',
  TELEGRAM_BOT_TOKEN: 'unused',
  TELEGRAM_ACTIVITY_CHANNEL_ID: '-100123',
}

beforeEach(() => {
  execute.mockReset()
  update.mockReset().mockReturnValue({ set: () => ({ where: async () => [] }) })
  sendMessage.mockReset()
  createTelegramClient.mockClear()
})

describe('privacy-safe public activity', () => {
  it('renders only generic event, exact amount, and authoritative Algeria context', () => {
    const cashback = renderPublicActivity({ event_type: 'cashback', amount_usd: '3.210000', country_code: 'DZ' })
    const withdrawal = renderPublicActivity({ event_type: 'withdrawal', amount_usd: '18.400000', country_code: null })
    expect(cashback).toContain('$3.21')
    expect(cashback).toContain('\u0627\u0644\u062c\u0632\u0627\u0626\u0631')
    expect(withdrawal).toContain('$18.40')
    expect(`${cashback}\n${withdrawal}`).not.toMatch(/pending|processing|settled|available|reserved|paid|confirmed|completed|provider|order|wallet|phone|telegram|user|claim|allocation/i)
  })

  it('delivers a claimed event once and marks it sent', async () => {
    execute.mockResolvedValue({ rows: [{
      claimed: [{ id: 1, event_type: 'cashback', amount_usd: '3.21', country_code: 'DZ', attempt_count: 1 }],
      pending: 1,
    }] })
    sendMessage.mockResolvedValue({ message_id: 9, chat: { id: -100123, type: 'channel' } })
    await expect(deliverPublicActivity(env)).resolves.toEqual({ sent: 1, pending: 0, manualReview: 0 })
    expect(sendMessage).toHaveBeenCalledOnce()
    expect(sendMessage.mock.calls[0][0]).toBe('-100123')
    expect(update).toHaveBeenCalledOnce()
  })

  it('retries a definite Telegram rejection without logging private payload data', async () => {
    execute.mockResolvedValue({ rows: [{
      claimed: [{ id: 2, event_type: 'withdrawal', amount_usd: '18.40', country_code: null, attempt_count: 1 }],
      pending: 1,
    }] })
    sendMessage.mockRejectedValue(new TelegramClientError('http', 'sensitive provider response', { httpStatus: 429 }))
    const set = vi.fn(() => ({ where: async () => [] }))
    update.mockReturnValue({ set })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(deliverPublicActivity(env)).resolves.toEqual({ sent: 0, pending: 1, manualReview: 0 })
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }))
    expect(error.mock.calls.flat().join(' ')).not.toContain('sensitive provider response')
    expect(error.mock.calls.flat().join(' ')).not.toContain('18.40')
    error.mockRestore()
  })

  it('does not automatically replay an ambiguous Telegram outcome', async () => {
    execute.mockResolvedValue({ rows: [{
      claimed: [{ id: 3, event_type: 'cashback', amount_usd: '4.20', country_code: null, attempt_count: 1 }],
    }] })
    sendMessage.mockRejectedValue(new TelegramClientError('network', 'response may have been lost'))
    const set = vi.fn(() => ({ where: async () => [] }))
    update.mockReturnValue({ set })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(deliverPublicActivity(env)).resolves.toEqual({ sent: 0, pending: 0, manualReview: 1 })
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: 'manual_review' }))
    expect(error.mock.calls.flat().join(' ')).not.toContain('response may have been lost')
    error.mockRestore()
  })

  it('quarantines a post when Telegram succeeds but recording delivery is ambiguous', async () => {
    execute.mockResolvedValue({ rows: [{
      claimed: [{ id: 4, event_type: 'withdrawal', amount_usd: '12.00', country_code: null, attempt_count: 1 }],
    }] })
    sendMessage.mockResolvedValue({ message_id: 10, chat: { id: -100123, type: 'channel' } })
    const failedWhere = vi.fn().mockRejectedValueOnce(new Error('database response lost'))
    const manualWhere = vi.fn().mockResolvedValueOnce([])
    update
      .mockReturnValueOnce({ set: () => ({ where: failedWhere }) })
      .mockReturnValueOnce({ set: () => ({ where: manualWhere }) })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(deliverPublicActivity(env)).resolves.toEqual({ sent: 0, pending: 0, manualReview: 1 })
    expect(sendMessage).toHaveBeenCalledOnce()
    expect(update.mock.calls).toHaveLength(2)
    expect(error.mock.calls.flat().join(' ')).not.toContain('database response lost')
    error.mockRestore()
  })

  it('does not reclaim stale sending rows or scan the whole outbox for counts', async () => {
    execute.mockResolvedValue({ rows: [{ claimed: [] }] })
    await expect(deliverPublicActivity(env)).resolves.toEqual({ sent: 0, pending: 0, manualReview: 0 })
    const query = String(execute.mock.calls[0][0])
    expect(query).not.toContain("status = 'sending'")
    expect(query).not.toContain('select count(*)')
  })
})
