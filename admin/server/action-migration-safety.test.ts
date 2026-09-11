import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('admin action migration safety', () => {
  it('contains isolated roles, schema and no application DML', () => {
    const sql = fs.readFileSync(path.resolve('drizzle/0010_many_lilandra.sql'), 'utf8').toLowerCase()
    expect(sql).toContain('admin_actions_api')
    expect(sql).toContain('admin_actions')
    expect(sql).toContain('admin_action_executor')
    expect(sql).toContain('revoke all on table')
    expect(sql).not.toMatch(/insert into public\\.(users|cashback_|withdrawal_|funding_)/)
    expect(sql).not.toMatch(/update public\\./)
    expect(sql).not.toMatch(/delete from public\\./)
  })
})

