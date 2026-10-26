import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
const source = (path: string) => readFileSync(resolve(path), 'utf8')
const migration = source('drizzle/0015_start_withdrawal_processing.sql')
describe('Phase 3C.7 static financial/security boundary', () => {
  it('contains the existing actions plus reveal and three method-specific evidence-recording routes', () => {
    const worker = source('admin/worker.ts')
    const routes = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), match => match[1])
    expect(routes).toEqual([
      '/api/admin/actions/home-promotions',
      '/api/admin/actions/home-promotions/:id/publication',
      '/api/admin/actions/home-promotions/featured-promo/health',
      '/api/admin/actions/home-promotions/featured-promo/discover',
      '/api/admin/actions/home-promotions/featured-promo/fetch',
      '/api/admin/actions/home-promotions/:id/featured-promo/import',
      '/api/admin/actions/home-promotions/:id/delete',
      '/api/admin/actions/promotion-media',
      '/api/admin/actions/team',
      '/api/admin/actions/team/:id',
      '/api/admin/read-state/support/:reference',
      '/api/admin/actions/support/:reference/reply',
      '/api/admin/actions/feature-controls/:featureId',
      '/api/admin/actions/notifications/:notificationId/retry',
      '/api/admin/actions/notifications/:notificationId/acknowledge',
      '/api/admin/actions/withdrawals/:withdrawalId/start-processing',
      '/api/admin/actions/withdrawals/:withdrawalId/reject',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/reveal-destination',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-usdt',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-mobile',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-paid-manual',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/mark-failed',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/retry',
      '/api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/request-replacement',
      '/api/admin/actions/withdrawals/:withdrawalId/finalize-paid',
      '/api/admin/actions/orders/:orderId/resync',
      '/api/admin/actions/provider/sync',
      '/api/admin/actions/withdrawal-methods/:methodId/presentation',
      '/api/admin/actions/orders/:orderId/delete',
      '/api/admin/actions/funding/drafts',
      '/api/admin/actions/funding/:id/confirm',
      '/api/admin/actions/funding/:id/cancel',
      '/api/admin/actions/users/:id/block',
      '/api/admin/actions/users/:id/unblock',
      '/api/admin/actions/users/:id/delete',
      '/api/admin/read-state/notifications/:id',
      '/api/admin/actions/expenses',
      '/api/admin/actions/expenses/:expenseId/correct',
      '/api/admin/actions/expenses/:expenseId/void',
      '/api/admin/actions/expense-categories',
      '/api/admin/actions/expense-categories/:categoryId',
      '/api/admin/actions/settings/minimum-withdrawal',
      '/api/admin/actions/settings/customer-share',
    ])
  })
  it('hardens the isolated function and grants only minimal column DML to the NOLOGIN owner', () => {
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain("concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text)")
    expect(migration).toContain('FOR UPDATE OF item')
    expect(migration).toContain('ORDER BY item.id')
    expect(migration).toContain('mapped_total <> w_amount')
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC/)
    expect(migration).not.toMatch(/EXECUTE\s+FORMAT|EXECUTE\s+'|GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_actions\s*;/i)
    expect(migration).not.toMatch(/GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_readonly\s*;/i)
    expect(migration).toContain('GRANT UPDATE (status, processing_at, updated_at)')
  })
  it('mutates only request status/timestamps plus audit and idempotency infrastructure', () => {
    expect(migration).not.toMatch(/(?:UPDATE|INSERT INTO|DELETE FROM)\s+public\.(?:cashback_items|withdrawal_payouts|funding\w*|cashback_claims|affiliate_orders|customer_notification_outbox)/i)
    expect(migration).not.toMatch(/sendMessage|telegramToken|externalPayment|\bfetch\(/i)
    expect(source('admin/server/withdrawal-processing.ts')).not.toMatch(/createDatabase\(|sendMessage|fetch\(/)
    expect(source('admin/server/withdrawal-read-model.ts')).not.toContain('action-db')
  })
  it('keeps read queries SELECT-only and the frontend credential-free', () => {
    expect(source('admin/server/read-service.ts')).not.toMatch(/\b(insert|update|delete|truncate|alter|drop)\b/i)
    const frontend = source('admin/app/StartWithdrawalProcessing.tsx')
    expect(frontend).not.toMatch(/DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL|postgres(?:ql)?:\/\/|TELEGRAM_BOT_TOKEN/)
    expect(frontend).not.toMatch(/[\uFFFD\u00e2\u00c2\u00f0]/)
  })
})
