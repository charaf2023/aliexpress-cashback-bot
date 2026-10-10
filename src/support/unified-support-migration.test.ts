import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0058_unified_support_inbox.sql', 'utf8')

describe('0058 unified support boundary', () => {
  it('uses fixed-search-path security-definer functions and revokes PUBLIC', () => {
    expect(migration.match(/SECURITY DEFINER SET search_path=pg_catalog,(?:admin_actions_api|cashly_runtime_api)/g)).toHaveLength(8)
    expect(migration).toContain('REVOKE ALL ON FUNCTION admin_actions_api.reply_support_ticket')
    expect(migration).toContain('REVOKE ALL ON FUNCTION cashly_runtime_api.reply_support_ticket_from_telegram')
    expect(migration).toContain('FROM PUBLIC,admin_readonly,cashly_runtime')
    expect(migration).toContain('FROM PUBLIC,admin_actions,admin_readonly')
  })

  it('grants only narrow function execution and never grants support-table DML to login roles', () => {
    expect(migration).toContain('TO admin_readonly')
    expect(migration).toContain('TO admin_actions')
    expect(migration).toContain('TO cashly_runtime')
    const grants = migration.split(/\r?\n/).filter(line => /^GRANT\s+(?:INSERT|UPDATE|DELETE)\b/i.test(line))
    for (const grant of grants) expect(grant).not.toMatch(/TO\s+(?:admin_actions|admin_readonly|cashly_runtime)\s*;/i)
  })

  it('derives presentation source deterministically without changing canonical support tables', () => {
    expect(migration).toContain("WHEN m.direction='customer_to_staff' AND m.source_reference IS NOT NULL THEN 'customer_web'")
    expect(migration).toContain("WHEN m.direction='staff_to_customer' AND m.source_reference IS NOT NULL THEN 'admin_web'")
    expect(migration).not.toMatch(/ALTER\s+TABLE\s+public\.support_(?:tickets|ticket_messages|delivery_outbox)/i)
  })

  it('keeps message bodies out of generic audit rows', () => {
    const auditStatements = migration.match(/INSERT INTO admin_actions_api\.admin_action_audit[^;]+/g) ?? []
    expect(auditStatements.length).toBeGreaterThan(0)
    for (const statement of auditStatements) expect(statement).not.toContain('p_body')
  })
})
