import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('Phase 3C.13 static payout safety', () => {
  const migration = source('drizzle/0022_mark_mobile_allocation_paid.sql')
  const worker = source('admin/worker.ts')
  const action = source('admin/server/allocation-paid-mobile.ts')
  const frontend = source('admin/app/MarkMobileAllocationPaid.tsx')

  it('exposes one mobile-only paid action without provider execution or finalization routes', () => {
    expect(worker.match(/mark-paid-mobile/g)).toHaveLength(1)
    expect(worker.match(/allocations\/:allocationId\/mark-failed/g)).toHaveLength(1)
    expect(worker).not.toMatch(/finalize-withdrawal|provider.*send/i)
    expect(action).not.toMatch(/TELEGRAM_BOT_TOKEN|fetch\(|walletAddress|phoneNumber/)
    expect(frontend).toContain('This does not send mobile credit.')
  })

  it('hardens its SECURITY DEFINER boundary and exact-decimal rules', () => {
    expect(migration).toContain('CREATE FUNCTION admin_actions_api.mark_mobile_allocation_paid')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain('round(allocation_row.amount_usd * rate, 2)')
    expect(migration).toContain("actual_amount <> expected_amount")
    expect(migration).toContain("allocation_row.method_code_snapshot <> 'mobile_topup'")
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.mark_mobile_allocation_paid[\s\S]+?FROM PUBLIC;/)
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION admin_actions_api\.mark_mobile_allocation_paid[\s\S]+?TO admin_actions;/)
    expect(migration).not.toMatch(/\bEXECUTE\s+format\b|\bUPDATE\s+public\.withdrawal_requests\b|\bUPDATE\s+public\.cashback_items\b/i)
  })

  it('never places destination material in payout evidence or audit state', () => {
    const evidenceInsert = migration.slice(
      migration.indexOf('INSERT INTO admin_actions_api.withdrawal_allocation_payouts'),
      migration.indexOf('UPDATE public.withdrawal_payout_allocations'),
    )
    expect(evidenceInsert).not.toMatch(/phoneNumber|mobileOperator|destination_data/)
    expect(migration).not.toMatch(/after_state[\s\S]{0,500}phoneNumber/i)
    expect(frontend).not.toMatch(/localStorage|sessionStorage|URLSearchParams/)
  })
})
