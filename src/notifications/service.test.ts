import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'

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
vi.mock('../telegram/client', () => ({
  createTelegramClient,
  TelegramClientError: class TelegramClientError extends Error {
    kind: string; httpStatus: number | null
    constructor(kind: string, message: string, options: { httpStatus?: number } = {}) { super(message); this.kind=kind; this.httpStatus=options.httpStatus ?? null }
  },
}))

import { deliverCustomerNotifications } from './service'
import { TelegramClientError } from '../telegram/client'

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
    const statement=new PgDialect().sqlToQuery(execute.mock.calls[0][0]).sql
    expect(statement).toContain('u.account_closed_at is not null')
    expect(statement).toContain('u.account_closed_at is null')
  })

  it('preserves send, status-update, and final queue-count behavior when work exists', async () => {
    execute.mockResolvedValue({
      rows: [{
        claimed: [{
          id: 7,
          telegram_user_id: '100',
          locale: 'fr',
          event_type: 'order_expired',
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
    expect(sendMessage.mock.calls[0][1]).toContain('Vérification de la commande expirée')
    expect(update).toHaveBeenCalledOnce()
    expect(select).toHaveBeenCalledOnce()
  })

  it('quarantines an ambiguous send instead of risking an automatic duplicate', async () => {
    execute.mockResolvedValue({
      rows: [{
        claimed: [{
          id: 8,
          telegram_user_id: '101',
          locale: 'ar',
          event_type: 'order_expired',
          payload: JSON.stringify({ kind: 'expired', orderSuffix: '5678' }),
          attempt_count: 1,
        }],
        pending: 1,
      }],
    })
    sendMessage.mockRejectedValue(new Error('synthetic delivery failure'))
    const set = vi.fn(() => ({ where: async () => [] }))
    update.mockReturnValue({ set })
    select.mockReturnValue({ from: () => ({ where: async () => [{ count: 1 }] }) })

    await expect(deliverCustomerNotifications(env)).resolves.toEqual({ sent: 0, pending: 1 })

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: 'manual_review' }))
  })

  it.each([
    [new TelegramClientError('http','synthetic',{httpStatus:429}),'pending'],
    [new TelegramClientError('configuration','synthetic'),'failed'],
  ] as const)('classifies retryable and terminal Telegram failures safely',async(error,status)=>{
    execute.mockResolvedValue({rows:[{claimed:[{id:9,telegram_user_id:'102',locale:'en',event_type:'withdrawal_paid',payload:JSON.stringify({kind:'withdrawal_paid',amount:'5.00',currency:'USD'}),attempt_count:1}],pending:1}]})
    sendMessage.mockRejectedValue(error)
    const set=vi.fn(()=>({where:async()=>[]})); update.mockReturnValue({set})
    select.mockReturnValue({from:()=>({where:async()=>[{count:status==='pending'?1:0}]})})
    await deliverCustomerNotifications(env)
    expect(set).toHaveBeenCalledWith(expect.objectContaining({status}))
    expect(JSON.stringify(set.mock.calls)).not.toContain('synthetic')
  })
})
