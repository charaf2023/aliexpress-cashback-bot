import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('destination-country migration', () => {
  const migration = readFileSync('drizzle/0052_customer_destination_country.sql', 'utf8')

  it('is additive, constrained, and distinguishes existing from new customers', () => {
    expect(migration.toLowerCase()).toContain("destination_country_code text not null default 'dz'")
    expect(migration).toContain('destination_country_confirmed_at timestamptz')
    expect(migration).toContain("destination_country_code ~ '^[A-Z]{2}$'")
    expect(migration).toContain('destination_country_confirmed_at = coalesce(created_at, clock_timestamp())')
    expect(migration).not.toMatch(/grant\s+(insert|update|delete)\s+on\s+public\.users/i)
    expect(migration).not.toMatch(/drop\s+(table|column)/i)
  })
})
