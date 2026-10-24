import { describe, expect, it, vi } from 'vitest'
import { verifyPublicTurnstile } from './turnstile'

const origin = 'https://cash-ly.com'
const request = new Request(`${origin}/api/public/shop`, { headers: { 'cf-connecting-ip': '192.0.2.10' } })
const env = { CASHLY_WEB_ORIGIN: origin, TURNSTILE_SECRET: 'local-test-only-secret' } as never
const success = { success: true, action: 'public_shop', hostname: 'cash-ly.com' }

describe('anonymous Turnstile Siteverify', () => {
  it('requires a token and configured secret without attempting network access', async () => {
    const verify = vi.fn()
    expect(await verifyPublicTurnstile(undefined, 'public_shop', request, env, verify)).toBe(false)
    expect(await verifyPublicTurnstile('token', 'public_shop', request,
      { CASHLY_WEB_ORIGIN: origin } as never, verify)).toBe(false)
    expect(verify).not.toHaveBeenCalled()
  })

  it('accepts only successful, action-bound, Cashly-hostname results', async () => {
    const verify = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) => Response.json(success))
    expect(await verifyPublicTurnstile('fresh-token', 'public_shop', request, env, verify)).toBe(true)
    expect(verify).toHaveBeenCalledOnce()
    expect(verify.mock.calls[0]?.[0]).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    const init = verify.mock.calls[0]?.[1] as RequestInit
    const body = init.body as URLSearchParams
    expect(body.get('secret')).toBe('local-test-only-secret')
    expect(body.get('response')).toBe('fresh-token')
    expect(body.get('remoteip')).toBe('192.0.2.10')
    for (const result of [{ ...success, success: false }, { ...success, action: 'pending_order' },
      { ...success, hostname: 'evil.example' }, { success: true }]) {
      expect(await verifyPublicTurnstile('fresh-token', 'public_shop', request, env,
        vi.fn(async () => Response.json(result)))).toBe(false)
    }
  })

  it('fails closed on network errors, HTTP failures, and malformed responses', async () => {
    for (const verify of [vi.fn(async () => { throw new Error('offline') }),
      vi.fn(async () => new Response(null, { status: 503 })),
      vi.fn(async () => new Response('{invalid', { status: 200 }))]) {
      expect(await verifyPublicTurnstile('fresh-token', 'pending_order', request, env, verify)).toBe(false)
    }
  })
})
