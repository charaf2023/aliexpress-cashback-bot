import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('Phase 3C.12 static financial boundary', () => {
  const migration = source('drizzle/0021_mark_usdt_allocation_paid.sql')
  const worker = source('admin/worker.ts')
  const action = source('admin/server/allocation-paid-usdt.ts')
  const frontend = source('admin/app/MarkUsdtAllocationPaid.tsx')

  it('preserves USDT and Mobile routes alongside manual payout and generic failed routes', () => {
    const paidRoutes = worker.match(/app\.post\([^\n]*allocations[^\n]*mark-paid/gi) ?? []
    expect(paidRoutes).toHaveLength(3)
    expect(worker).toContain('/allocations/:allocationId/mark-paid-usdt')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-mobile')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-manual')
    expect(worker.match(/allocations\/:allocationId\/mark-failed/g)).toHaveLength(1)
    const literalRoutes = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), match => match[1])
    expect(literalRoutes).toHaveLength(43)
    expect(literalRoutes).toContain('/api/admin/actions/users/:id/block')
    expect(literalRoutes).toContain('/api/admin/actions/users/:id/unblock')
    expect(literalRoutes).toContain('/api/admin/actions/users/:id/delete')
    expect(literalRoutes).toContain('/api/admin/actions/orders/:orderId/delete')
    expect(worker.match(/app\.post\(/g)).toHaveLength(47)
  })

  it('hardens one narrow function without direct login-role DML or dynamic SQL', () => {
    expect(migration).toContain('CREATE FUNCTION admin_actions_api.mark_usdt_allocation_paid')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain("concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text)")
    expect(migration).toContain('ORDER BY a.id FOR UPDATE')
    expect(migration).toContain('ORDER BY item.id FOR SHARE OF item')
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.mark_usdt_allocation_paid[\s\S]+?FROM PUBLIC;/)
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION admin_actions_api\.mark_usdt_allocation_paid[\s\S]+?TO admin_actions;/)
    expect(migration).not.toMatch(/EXECUTE\s+FORMAT|EXECUTE\s+'|GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_actions\s*;/i)
    expect(migration).not.toMatch(/GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_readonly\s*;/i)
  })

  it('uses exact PostgreSQL numeric rules and leaves parent/cashback state untouched', () => {
    expect(migration).toContain('allocated_confirmation <> allocation_row.amount_usd')
    expect(migration).toContain('actual_amount <> allocation_row.amount_usd')
    expect(migration).toContain("actual_payout_currency, evidence_type, external_reference")
    expect(migration).toContain("SET state = 'paid', paid_at = paid_timestamp")
    expect(migration).not.toMatch(/UPDATE\s+public\.withdrawal_requests/i)
    expect(migration).not.toMatch(/UPDATE\s+public\.cashback_items/i)
    expect(migration).not.toMatch(/sendMessage|telegram|externalPayment|\bfetch\(/i)
    expect(action).not.toMatch(/Number\(|parseFloat|parseInt|Math\./)
  })

  it('never carries a destination, credential, or provider call through the action layer', () => {
    const combined = action + frontend
    expect(action).not.toMatch(/walletAddress|destination_data|DATABASE_URL|TELEGRAM_BOT_TOKEN|\bfetch\(/)
    expect(frontend).not.toMatch(/localStorage|sessionStorage|walletAddress|ADMIN_ACTIONS_DATABASE_URL|DATABASE_URL/)
    expect(frontend).toContain('This does NOT send USDT.')
    expect(frontend).toContain("adminSensitivePost")
    expect(frontend).toContain("crypto.randomUUID()")
  })

  it('records only masked transaction evidence in sanitized audit text', () => {
    expect(migration).toContain("'withdrawal.allocation.mark_paid_usdt'")
    expect(migration).toContain('reference_suffix=')
    expect(migration).not.toMatch(/after_state[^;]*walletAddress|after_state[^;]*destination_data/i)
    expect(migration).toContain("actor_type, actor_reference, actor_email_safe")
    expect(migration).toContain("'cloudflare_access'")
  })
})
