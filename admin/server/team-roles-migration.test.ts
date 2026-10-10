import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0059_admin_team_roles.sql', 'utf8')

describe('0059 Admin Team & Roles migration', () => {
  it('creates dedicated principals and append-only history with constrained identities', () => {
    expect(migration).toContain('CREATE TABLE admin_actions_api.admin_principals')
    expect(migration).toContain('CREATE TABLE admin_actions_api.admin_principal_history')
    expect(migration).toContain("role IN('owner','finance','operations','support','read_only')")
    expect(migration).toContain("state IN('pending','active','disabled')")
    expect(migration).toContain('access_subject text UNIQUE')
    expect(migration).toContain('admin_principals_normalized_email_unique')
  })

  it('exposes only narrow security-definer functions with fixed search paths', () => {
    for (const name of [
      'resolve_admin_principal', 'list_admin_team_members', 'list_admin_principal_history',
      'create_admin_team_member', 'change_admin_team_member',
    ]) expect(migration).toContain(`admin_actions_api.${name}`)
    expect((migration.match(/SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api/g) ?? [])).toHaveLength(5)
    expect(migration).toContain('FROM PUBLIC,admin_actions,admin_readonly,cashly_runtime')
    expect(migration).toContain('TO admin_actions')
    expect(migration).toContain('TO admin_readonly')
    expect(migration).toContain('REVOKE ALL ON admin_actions_api.admin_principals,admin_actions_api.admin_principal_history')
  })

  it('enforces optimistic concurrency, idempotency, and the active-Owner invariant in PostgreSQL', () => {
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended('admin-owner-invariant',0))")
    expect(migration).toContain('v.version<>p_expected_version')
    expect(migration).toContain("RETURN QUERY SELECT 'last_owner'")
    expect(migration).toContain('h.idempotency_key=p_idempotency_key')
    expect(migration).toContain("UNIQUE(actor_subject,action_type,principal_id,idempotency_key)")
  })

  it('records role/status history and safe generic audit without tokens', () => {
    for (const action of [
      'admin_member_added', 'admin_member_activated', 'admin_role_changed',
      'admin_member_disabled', 'admin_member_restored', 'admin_pending_member_cancelled',
    ]) expect(migration).toContain(action)
    expect(migration).toContain('admin_actions_api.admin_action_audit')
    expect(migration).not.toMatch(/access[_ ]?token|jwt|cookie/i)
  })
})
