import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('customer web read index migration', () => {
  const migration = readFileSync('drizzle/0050_customer_read_indexes.sql', 'utf8')

  it('adds only the bounded customer claim read index', () => {
    expect(migration).toContain('CREATE INDEX IF NOT EXISTS cashback_claims_user_claimed_at_idx')
    expect(migration).toContain('ON public.cashback_claims (user_id, claimed_at DESC)')
    expect(migration).not.toMatch(/INSERT|UPDATE|DELETE|DROP|TRUNCATE|GRANT/i)
  })
})
