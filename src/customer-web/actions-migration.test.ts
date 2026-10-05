import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('C2 customer web actions migration', () => {
  const migration = readFileSync('drizzle/0051_customer_web_actions.sql', 'utf8')

  it('adds opaque owner-scoped references without replacing financial ownership', () => {
    expect(migration).toContain('ALTER TABLE public.cashback_claims')
    expect(migration).toContain('web_reference uuid NOT NULL DEFAULT gen_random_uuid()')
    expect(migration).toContain('support_tickets_web_reference_unique')
    expect(migration).not.toMatch(/drop\s+(table|column).*user_id/i)
  })

  it('stores only hashed, short-lived, single-use handoff authority', () => {
    const handoffs = migration.slice(migration.indexOf('CREATE TABLE public.customer_web_handoffs'), migration.indexOf('REVOKE ALL ON SEQUENCE public.customer_web_handoffs_id_seq') + 80)
    expect(handoffs).toContain('token_hash text NOT NULL UNIQUE')
    expect(handoffs).toContain("expires_at <= created_at + interval '5 minutes'")
    expect(handoffs).toContain('consumed_at timestamptz')
    expect(handoffs).not.toMatch(/telegram_user_id|raw_token|session_token/i)
  })

  it('adds bounded web idempotency without changing withdrawal states', () => {
    expect(migration).toContain('withdrawal_requests_customer_idempotency_unique')
    expect(migration).toContain('support_ticket_messages_web_source_unique')
    expect(migration).not.toMatch(/alter table public\.cashback_items.*state/is)
  })

  it('adds an opaque owner adapter that delegates replacement semantics to the existing state machine', () => {
    expect(migration).toContain('withdrawal_allocation_replacement_requests_web_reference_unique')
    expect(migration).toContain('list_replacement_requests_for_customer_id')
    expect(migration).toContain('confirm_allocation_replacement_for_customer_id')
    expect(migration).toContain('FROM bot_actions_api.confirm_allocation_replacement(')
    expect(migration).toContain('RETURNS TABLE(result_code text, resulting_state text)')
    expect(migration).not.toMatch(/confirm_allocation_replacement_for_customer_id[\s\S]*INSERT INTO public\.withdrawal_payout_allocations/i)
  })

  it('keeps replacement wrappers least-privilege and does not return internal allocation IDs', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id(integer,uuid,integer,jsonb,text) FROM PUBLIC')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id(integer,uuid,integer,jsonb,text) TO bot_replacement_actions')
    const wrapper = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id'))
    expect(wrapper).not.toMatch(/replacement_allocation_id\s+integer/)
  })
})
