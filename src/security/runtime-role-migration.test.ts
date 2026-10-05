import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(resolve('drizzle/0053_cashly_runtime_least_privilege.sql'), 'utf8')

describe('cashly_runtime privilege migration', () => {
  it('keeps credential creation operational and secrets out of version control', () => {
    expect(migration).not.toMatch(/create\s+role\s+cashly_runtime/i)
    expect(migration).not.toMatch(/(?:encrypted\s+)?password\s+(?:'|null)/i)
    expect(migration).toContain('cashly_runtime role must be provisioned before migration 0053')
    expect(migration).toContain('NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole')
  })

  it('uses a fixed-search-path definer only for the authoritative withdrawal transaction', () => {
    expect(migration).toContain('SECURITY DEFINER\nSET search_path = pg_catalog, public, admin_actions_api')
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toContain('FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions')
    expect(migration).toContain('TO cashly_runtime;')
  })

  it('explicitly denies direct financial and replacement mutation surfaces', () => {
    expect(migration).toContain('REVOKE INSERT, UPDATE, DELETE ON public.cashback_items')
    expect(migration).toContain('admin_actions_api.withdrawal_allocation_replacement_requests')
    expect(migration).toContain('REVOKE ALL ON SEQUENCE public.cashback_items_id_seq')
    expect(migration).toContain('admin_actions_api.withdrawal_allocation_replacement_drafts_id_seq')
    expect(migration).not.toMatch(/GRANT\s+ALL/i)
  })
})
