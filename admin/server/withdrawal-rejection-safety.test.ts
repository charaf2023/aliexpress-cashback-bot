import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')
const migration = source('drizzle/0016_reject_requested_withdrawal.sql')

describe('Phase 3C.8 static financial and security boundary', () => {
  it('hardens one narrowly scoped rejection function', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION admin_actions_api.reject_withdrawal')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain("concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text)")
    expect(migration).toContain('ORDER BY item.id')
    expect(migration).toContain('FOR UPDATE OF item')
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC/)
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION')
    expect(migration).not.toMatch(/EXECUTE\s+FORMAT|EXECUTE\s+'/)
  })
  it('grants no direct DML to login or read roles and no unrelated mutation', () => {
    expect(migration).not.toMatch(/GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_actions\s*;/i)
    expect(migration).not.toMatch(/GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO admin_readonly\s*;/i)
    expect(migration).not.toMatch(/(?:UPDATE|INSERT INTO|DELETE FROM)\s+public\.(?:withdrawal_payouts|funding\w*|cashback_claims|affiliate_orders|users)/i)
    expect(migration).toContain("SET state = 'available'")
    expect(migration).toContain("SET status = 'rejected'")
    expect(migration).toContain('withdrawal_rejected:')
    expect(migration).not.toMatch(/sendMessage|telegramToken|externalPayment|\bfetch\(/i)
  })
  it('enforces exact totals, payout absence, locks, audit, idempotency, and atomic outbox', () => {
    for (const guard of [
      'mapped_count < 1', 'owner_mismatch_count > 0', 'reserved_count <> mapped_count',
      'mapped_total <> w_amount', 'current_total <> mapped_total', 'payout_count > 0',
      'notification_count > 0', 'updated_item_count <> mapped_count',
    ]) expect(migration).toContain(guard)
    expect(migration).toContain("'withdrawal.reject'")
    expect(migration).toContain('admin_action_idempotency')
    expect(migration).toContain('admin_action_audit')
    expect(migration).toContain('customer_notification_outbox')
    expect(migration).toContain('outbox_inserted_count <> 1')
  })
  it('keeps the action service isolated and the frontend credential free', () => {
    const service = source('admin/server/withdrawal-rejection.ts')
    const frontend = source('admin/app/RejectWithdrawal.tsx')
    expect(service).toContain('createActionDatabase')
    expect(service).not.toContain('createDatabase(')
    expect(service).not.toMatch(/sendMessage|fetch\(/)
    expect(frontend).not.toMatch(/DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL|postgres(?:ql)?:\/\/|TELEGRAM_BOT_TOKEN/)
    expect(frontend).not.toMatch(/[\uFFFD\u00e2\u00c2\u00f0]/)
  })
})
