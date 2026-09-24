import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('Phase 3C.15 static confirmed-unpaid boundary', () => {
  const migration = source('drizzle/0023_mark_allocation_failed.sql')
  const worker = source('admin/worker.ts')
  const action = source('admin/server/allocation-failed.ts')
  const frontend = source('admin/app/MarkAllocationFailed.tsx')

  it('exposes exactly one generic failed route and no retry or parent finalization', () => {
    expect(worker.match(/allocations\/:allocationId\/mark-failed/g)).toHaveLength(1)
    expect(worker.match(/allocations\/:allocationId\/mark-paid-/g)).toHaveLength(2)
    expect(worker).not.toMatch(/allocations\/:allocationId\/(?:retry|replace)/i)
    expect(worker).not.toMatch(/withdrawals\/:withdrawalId\/(?:finalize|mark-paid|mark-failed)/i)
  })

  it('hardens one SECURITY DEFINER function with the shared decision lock', () => {
    expect(migration).toContain('CREATE FUNCTION admin_actions_api.mark_allocation_failed')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain("concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text)")
    expect(migration).toContain('ORDER BY a.id FOR UPDATE')
    expect(migration).toContain('ORDER BY item.id FOR SHARE OF item')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.mark_allocation_failed[\s\S]+?FROM PUBLIC;/)
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION admin_actions_api\.mark_allocation_failed[\s\S]+?TO admin_actions;/)
    expect(migration).not.toMatch(/\bEXECUTE\s+format\b|GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_actions/i)
  })

  it('changes only the allocation terminal state and immutable failure/audit infrastructure', () => {
    expect(migration).toContain("SET state='failed', failed_at=failed_timestamp, updated_at=failed_timestamp")
    expect(migration).not.toMatch(/UPDATE\s+public\.(?:withdrawal_requests|cashback_items)/i)
    expect(migration).not.toMatch(/INSERT\s+INTO\s+(?:public\.)?(?:withdrawal_payouts|customer_notification_outbox)/i)
    expect(migration).not.toMatch(/sendMessage|telegram|provider.*send|\bfetch\(/i)
    expect(action).not.toMatch(/Number\(|parseFloat|parseInt|Math\./)
  })

  it('keeps destinations, credentials, and provider data out of the action and audit', () => {
    const audit = migration.slice(migration.lastIndexOf('INSERT INTO admin_actions_api.admin_action_audit'))
    expect(audit).not.toMatch(/walletAddress|phoneNumber|destination_data/)
    expect(action + frontend).not.toMatch(/ADMIN_ACTIONS_DATABASE_URL|DATABASE_URL|TELEGRAM_BOT_TOKEN/)
    expect(frontend).not.toMatch(/localStorage|sessionStorage|URLSearchParams/)
    expect(frontend).toContain('If the outcome is uncertain, leave this allocation Processing.')
  })
})
