import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0054_google_cross_provider_identity.sql','utf8')

describe('Google cross-provider identity migration', () => {
  it('allows Google-only canonical users without moving financial ownership', () => {
    expect(migration).toContain('ALTER COLUMN telegram_user_id DROP NOT NULL')
    expect(migration).toContain('INSERT INTO public.users(telegram_user_id,telegram_username,locale)')
    expect(migration).toContain('create_pending_customer(p_token_hash text, p_expected_provider text)')
    expect(migration).not.toMatch(/UPDATE\s+public\.(cashback|withdrawal|support|affiliate)/i)
  })
  it('stores short-lived hash-only pending identity authority and no provider tokens', () => {
    expect(migration).toContain('token_hash text NOT NULL UNIQUE')
    expect(migration).toContain("expires_at <= created_at + interval '15 minutes'")
    expect(migration).not.toMatch(/access_token|refresh_token|id_token|authorization_code/i)
    expect(migration).toContain('ORDER BY expires_at LIMIT 25')
  })
  it('requires verified control and fails closed instead of matching mutable profile data', () => {
    expect(migration).toContain('identities_belong_to_different_accounts')
    expect(migration).toContain('identity_already_connected_elsewhere')
    expect(migration).not.toMatch(/WHERE[^;]*(email|provider_username)\s*=/i)
  })
  it('keeps cashly_runtime on narrow definer functions with financial DML revoked', () => {
    expect(migration).toContain('CREATE SCHEMA cashly_identity_api AUTHORIZATION admin_action_executor')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, public')
    expect(migration).toContain('REVOKE INSERT,UPDATE,DELETE ON public.customer_identities')
    expect(migration).not.toMatch(/GRANT\s+ALL/i)
  })
})
