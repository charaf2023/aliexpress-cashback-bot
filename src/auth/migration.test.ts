import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('customer identity migration', () => {
  const migration = readFileSync('drizzle/0049_cashly_customer_identity.sql', 'utf8')
  it('is additive and preserves public.users financial ownership', () => {
    expect(migration).toContain('CREATE TABLE public.customer_identities')
    expect(migration).toContain('REFERENCES public.users(id)')
    expect(migration).not.toMatch(/DROP\s+TABLE|DELETE\s+FROM\s+public\.users/i)
  })
  it('backfills Telegram locators and enforces provider uniqueness', () => {
    expect(migration).toContain("SELECT id, 'telegram', NULL, telegram_user_id")
    expect(migration).toContain('customer_identities_provider_subject_unique')
    expect(migration).toContain('customer_identities_provider_user_id_unique')
    expect(migration).toContain('UNIQUE (user_id, provider)')
  })
  it('stores only hashes for flows and sessions and revokes public routine execution', () => {
    expect(migration).toContain('state_hash text PRIMARY KEY')
    expect(migration).toContain('token_hash text NOT NULL UNIQUE')
    expect(migration).not.toMatch(/access_token|id_token|authorization_code/i)
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.resolve_verified_telegram_identity')
  })
})
