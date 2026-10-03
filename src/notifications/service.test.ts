import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, select, update, sendMessage, createTelegramClient } = vi.hoisted(() => {
  const send = vi.fn()
  return {
    execute: vi.fn(),
    select: vi.fn(),
    update: vi.fn(),
    sendMessage: send,
    createTelegramClient: vi.fn(() => ({ sendMessage: send })),
  }
})

vi.mock('../db/client', () => ({
  createDatabase: () => ({ execute, select, update }),
}))
vi.mock('../telegram/client', () => ({ createTelegramClient }))

import { deliverCustomerNotifications } from './service'

const env = {
  DATABASE_URL: 'unused',
  TELEGRAM_BOT_TOKEN: 'unused',
}

beforeEach(() => {
  execute.mockReset()
  select.mockReset()
  update.mockReset()
  sendMessage.mockReset()
  createTelegramClient.mockClear()
})

describe('notification delivery empty-work fast path', () => {
  it('returns the accurate queue count from one query without creating a transport', async () => {
    execute.mockResolvedValue({ rows: [{ claimed: [], pending: 2 }] })

    await expect(deliverCustomerNotifications(env)).resolves.toEqual({ sent: 0, pending: 2 })

    expect(execute).toHaveBeenCalledOnce()
    expect(select).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(createTelegramClient).not.toHaveBeenCalled()
  })

  it('preserves send, status-update, and final queue-count behavior when work exists', async () => {
    execute.mockResolvedValue({
      rows: [{
        claimed: [{
          id: 7,
          telegram_user_id: '100',
          locale: 'fr',
          payload: JSON.stringify({ kind: 'expired', orderSuffix: '1234' }),
          attempt_count: 1,
        }],
        pending: 1,
      }],
    })
    sendMessage.mockResolvedValue(undefined)
    update.mockReturnValue({ set: () => ({ where: async () => [] }) })
    select.mockReturnValue({ from: () => ({ where: async () => [{ count: 0 }] }) })

    await expect(deliverCustomerNotifications(env)).resolves.toEqual({ sent: 1, pending: 0 })

    expect(sendMessage).toHaveBeenCalledOnce()
    expect(sendMessage.mock.calls[0][1]).toContain('Vérification terminée')
    expect(update).toHaveBeenCalledOnce()
    expect(select).toHaveBeenCalledOnce()
  })

  it('preserves the existing retry outcome when delivery fails', async () => {
    execute.mockResolvedValue({
      rows: [{
        claimed: [{
          id: 8,
          telegram_user_id: '101',
          locale: 'ar',
          payload: JSON.stringify({ kind: 'expired', orderSuffix: '5678' }),
        }],
        pending: 1,
      }],
    })
    sendMessage.mockRejectedValue(new Error('synthetic delivery failure'))
    const set = vi.fn(() => ({ where: async () => [] }))
    update.mockReturnValue({ set })
    select.mockReturnValue({ from: () => ({ where: async () => [{ count: 1 }] }) })

    await expect(deliverCustomerNotifications(env)).resolves.toEqual({ sent: 0, pending: 1 })

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }))
  })
})
