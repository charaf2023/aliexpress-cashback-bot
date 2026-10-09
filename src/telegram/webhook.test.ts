import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('./handler', () => ({ handleTelegramUpdate: mocks.update }))

import { handleTelegramWebhook, TELEGRAM_WEBHOOK_BODY_BYTE_CAP } from './webhook'

const secret = 'telegram-webhook-secret'
const env = { TELEGRAM_WEBHOOK_SECRET: secret } as never

function webhook(body: BodyInit, suppliedSecret = secret): Request {
  return new Request('https://cashly.example/telegram/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': suppliedSecret },
    body,
  })
}

describe('Telegram webhook body cap', () => {
  beforeEach(() => vi.clearAllMocks())

  it('rejects an oversized streaming body before bot handling', async () => {
    const response = await handleTelegramWebhook(webhook(new Uint8Array(TELEGRAM_WEBHOOK_BODY_BYTE_CAP + 1)), env)
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'payload_too_large' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('preserves valid-size webhook behavior', async () => {
    const response = await handleTelegramWebhook(webhook(JSON.stringify({ update_id: 123 })), env)
    expect(response.status).toBe(200)
    expect(mocks.update).toHaveBeenCalledOnce()
  })

  it('rejects a bad secret before reading or dispatching the body', async () => {
    const response = await handleTelegramWebhook(webhook(new Uint8Array(TELEGRAM_WEBHOOK_BODY_BYTE_CAP + 1), 'wrong'), env)
    expect(response.status).toBe(401)
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
