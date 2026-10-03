import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Cashly locale migration', () => {
  const migration = readFileSync('drizzle/0047_cashly_customer_locale.sql', 'utf8')

  it('is additive and defaults existing users to constrained Arabic', () => {
    expect(migration).toMatch(/ALTER TABLE public\.users\s+ADD COLUMN locale text DEFAULT 'ar' NOT NULL/i)
    expect(migration).toMatch(/CHECK \(locale IN \('ar', 'en', 'fr'\)\)/i)
    expect(migration).not.toMatch(/\b(?:DROP|DELETE|TRUNCATE)\b/i)
  })
})
