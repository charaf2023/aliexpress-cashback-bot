import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { applyApplicationRateLimit } from './rate-limit'

function fixedWindow(limit: number): RateLimit {
  const counts = new Map<string, number>()
  return {
    async limit({ key }) {
      const next = (counts.get(key) ?? 0) + 1
      counts.set(key, next)
      return { success: next <= limit }
    },
  }
}

describe('Phase A Workers application rate limits', () => {
  it('allows requests below the threshold and rejects burst and minute excess', async () => {
    const burst = fixedWindow(3)
    const minute = fixedWindow(8)
    for (let index = 0; index < 3; index += 1) {
      expect(await applyApplicationRateLimit({ category: 'shop', subject: '71', burst, minute })).toBe('allowed')
    }
    expect(await applyApplicationRateLimit({ category: 'shop', subject: '71', burst, minute })).toBe('denied')

    const generousBurst = fixedWindow(100)
    const minuteOnly = fixedWindow(8)
    for (let index = 0; index < 8; index += 1) {
      expect(await applyApplicationRateLimit({ category: 'shop', subject: '72', burst: generousBurst, minute: minuteOnly })).toBe('allowed')
    }
    expect(await applyApplicationRateLimit({ category: 'shop', subject: '72', burst: generousBurst, minute: minuteOnly })).toBe('denied')
  })

  it('isolates canonical users and route categories', async () => {
    const limiter = fixedWindow(1)
    expect(await applyApplicationRateLimit({ category: 'shop', subject: '71', minute: limiter })).toBe('allowed')
    expect(await applyApplicationRateLimit({ category: 'shop', subject: '71', minute: limiter })).toBe('denied')
    expect(await applyApplicationRateLimit({ category: 'shop', subject: '72', minute: limiter })).toBe('allowed')
    expect(await applyApplicationRateLimit({ category: 'order_claim', subject: '71', minute: limiter })).toBe('allowed')
  })

  it('fails closed and logs no subject when a binding throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failing = { limit: async () => { throw new Error('binding unavailable for customer 71') } } as RateLimit
    expect(await applyApplicationRateLimit({ category: 'shop', subject: '71', minute: failing })).toBe('unavailable')
    expect(JSON.stringify(log.mock.calls)).not.toContain('71')
    expect(JSON.stringify(log.mock.calls)).not.toContain('binding unavailable')
  })

  it('declares the exact launch limits with distinct binding namespaces', () => {
    const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')) as {
      ratelimits: Array<{ name: string; namespace_id: string; simple: { limit: number; period: number } }>
    }
    const limits = Object.fromEntries(config.ratelimits.map(binding => [binding.name, binding.simple]))
    expect(limits).toMatchObject({
      CUSTOMER_READ_BURST_LIMITER: { limit: 30, period: 10 }, CUSTOMER_READ_MINUTE_LIMITER: { limit: 120, period: 60 },
      SHOP_BURST_LIMITER: { limit: 3, period: 10 }, SHOP_MINUTE_LIMITER: { limit: 8, period: 60 },
      ORDER_CLAIM_BURST_LIMITER: { limit: 3, period: 10 }, ORDER_CLAIM_MINUTE_LIMITER: { limit: 8, period: 60 },
      SUPPORT_CREATE_BURST_LIMITER: { limit: 2, period: 10 }, SUPPORT_CREATE_MINUTE_LIMITER: { limit: 4, period: 60 },
      SUPPORT_REPLY_BURST_LIMITER: { limit: 5, period: 10 }, SUPPORT_REPLY_MINUTE_LIMITER: { limit: 10, period: 60 },
      ACCOUNT_MUTATION_BURST_LIMITER: { limit: 4, period: 10 }, ACCOUNT_MUTATION_MINUTE_LIMITER: { limit: 12, period: 60 },
      FINANCIAL_MUTATION_BURST_LIMITER: { limit: 2, period: 10 }, FINANCIAL_MUTATION_MINUTE_LIMITER: { limit: 5, period: 60 },
      LOGOUT_MINUTE_LIMITER: { limit: 5, period: 60 },
      IDENTITY_DECISION_BURST_LIMITER: { limit: 2, period: 10 }, IDENTITY_DECISION_MINUTE_LIMITER: { limit: 5, period: 60 },
    })
    const phaseA = config.ratelimits.filter(binding => !binding.name.endsWith('_IP_LIMITER'))
    expect(phaseA).toHaveLength(17)
    expect(new Set(phaseA.map(binding => binding.namespace_id)).size).toBe(17)
  })
})
