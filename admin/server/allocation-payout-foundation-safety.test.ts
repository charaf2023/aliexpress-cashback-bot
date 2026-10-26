import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('Phase 3C.11 static security boundary', () => {
  const migration = source('drizzle/0020_allocation_payout_evidence_reveal.sql')
  const worker = source('admin/worker.ts')

  it('preserves destination reveal and all three method-specific paid allocation routes', () => {
    const literalRoutes = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), match => match[1])
    expect(literalRoutes).toContain(
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/reveal-destination',
    )
    expect(literalRoutes).toContain(
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-usdt',
    )
    expect(literalRoutes).toContain(
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-mobile',
    )
    expect(literalRoutes).toContain(
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-manual',
    )
    expect(worker.match(/allocations\/:allocationId\/mark-failed/g)).toHaveLength(1)
    // Includes Owner-only promotion discovery, RPC health, and publication actions alongside established Admin routes.
    expect(literalRoutes).toHaveLength(43)
    expect(literalRoutes).toContain('/api/admin/actions/users/:id/block')
    expect(literalRoutes).toContain('/api/admin/actions/users/:id/unblock')
    expect(literalRoutes).toContain('/api/admin/actions/users/:id/delete')
    expect(literalRoutes).toContain('/api/admin/actions/orders/:orderId/delete')
    expect(worker).toContain("for (const operation of ['create', 'update'] as const)")
    expect(worker).toContain("for (const enabled of [true, false] as const)")
  })

  it('hardens the reveal procedure and excludes the destination from audit text', () => {
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.reveal_[^;]+\s+FROM PUBLIC/)
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION admin_actions_api\.reveal_[^;]+\s+TO admin_actions/)
    expect(migration).not.toMatch(/EXECUTE\s+FORMAT|EXECUTE\s+'|GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_actions\s*;/i)
    const auditInsert = migration.slice(
      migration.lastIndexOf('INSERT INTO admin_actions_api.admin_action_audit'),
      migration.lastIndexOf('RETURN QUERY SELECT'),
    )
    expect(auditInsert).not.toMatch(/safe_destination|destination_data|walletAddress|phoneNumber/)
  })

  it('makes payout evidence allocation-unique, exact, immutable, and inaccessible to app roles', () => {
    expect(migration).toContain('allocation_id integer NOT NULL UNIQUE')
    expect(migration).toContain("actual_payout_amount IS DISTINCT FROM allocation_row.amount_usd")
    expect(migration).toContain('round(allocation_row.amount_usd * NEW.exchange_rate, 2)')
    expect(migration).toContain('withdrawal_allocation_payouts_immutable')
    expect(migration).toContain('actor_type IN')
    expect(migration).toContain("'cloudflare_access'")
    expect(migration).toContain("'telegram_admin'")
    expect(migration).toContain('REVOKE ALL ON admin_actions_api.withdrawal_allocation_payouts FROM PUBLIC, admin_actions, admin_readonly')
    expect(migration).not.toMatch(/GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_readonly\s*;/i)
  })

  it('keeps the sensitive frontend value in memory with no-store transport only', () => {
    const component = source('admin/app/RevealAllocationDestination.tsx')
    const api = source('admin/app/api.ts')
    expect(component).not.toMatch(/localStorage|sessionStorage|URLSearchParams/)
    expect(api).toContain("cache: 'no-store'")
    expect(api).toContain("referrerPolicy: 'no-referrer'")
    expect(component).not.toMatch(/console\.|analytics|Mark allocation paid|Mark allocation failed/)
  })
})
