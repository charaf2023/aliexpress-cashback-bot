import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0055_identity_security_definer_ownership.sql', 'utf8')
const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
  entries: Array<{ idx: number; tag: string }>
}

const signatures = [
  'resolve_identity(text, text, text)',
  'create_pending_identity(\n  text, text, text, text, text, text, text, text, timestamptz, timestamptz\n)',
  'attach_identity(integer, text, text, text, text)',
  'get_pending_identity(text)',
  'start_pending_link(text, text)',
  'create_pending_customer(text, text)',
  'link_pending_to_verified(bigint, text, text, text, text)',
]

describe('identity SECURITY DEFINER ownership repair migration', () => {
  it('changes only the seven exact identity function owners', () => {
    const statements = migration.replace(/^--.*$/gm, '')
    expect(migration.match(/ALTER FUNCTION/g)).toHaveLength(7)
    for (const signature of signatures) {
      expect(migration).toContain(`ALTER FUNCTION cashly_identity_api.${signature}`)
    }
    expect(migration.match(/OWNER TO admin_action_executor/g)).toHaveLength(7)
    expect(statements).not.toMatch(/^\s*(CREATE|REPLACE|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b|^\s*ALTER\s+TABLE\b/im)
  })

  it('keeps migration 0055 journaled once after the reconciliation migration is added', () => {
    expect(journal.entries).toHaveLength(61)
    expect(journal.entries.filter((entry) => entry.tag === '0055_identity_security_definer_ownership'))
      .toEqual([expect.objectContaining({ idx: 55, tag: '0055_identity_security_definer_ownership' })])
    expect(journal.entries.at(-1)).toEqual(expect.objectContaining({ idx: 60, tag: '0061_financial_reconciliation_center' }))
  })
})
