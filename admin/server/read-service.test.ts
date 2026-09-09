import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getReadOnlySettings, maskIdentifier } from './read-service'

describe('admin read service safety', () => {
  it('masks customer and payout identifiers without exposing short values', () => {
    expect(maskIdentifier('123456789')).toBe('\u2022\u2022\u2022\u20226789')
    expect(maskIdentifier('12')).toBe('\u2022\u2022\u2022\u2022\u2022\u202212')
    expect(maskIdentifier(null)).toBe('Unavailable')
  })

  it('returns only informational settings', () => {
    expect(getReadOnlySettings({
      ALIEXPRESS_SHIP_TO_COUNTRY: 'DZ',
      CUSTOMER_COMMISSION_SHARE_PERCENT: '30',
      CUSTOMER_MIN_WITHDRAWAL_USD: '5',
    })).toEqual({
      targetMarket: 'DZ',
      customerCashbackSharePercent: '30',
      minimumWithdrawalUsd: '5',
      mode: 'read_only',
    })
  })

  it('contains SELECT queries only and preserves exact PostgreSQL numeric results as text', () => {
    const source = readFileSync(fileURLToPath(new URL('./read-service.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/\b(insert|update|delete|upsert|alter|drop|truncate|create\s+table)\b/i)
    expect(source).toContain("source_currency = 'USD'")
    expect(source).toContain('settled_waiting_withdrawal')
    expect(source).toContain('reserved_for_withdrawal')
    expect(source).toMatch(/coalesce\(sum\([^)]+\)[\s\S]*?0\)::text/i)
  })
})
