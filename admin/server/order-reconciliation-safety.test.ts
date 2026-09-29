import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')
const migration = source('drizzle/0036_shared_order_reconciliation.sql')

describe('shared order reconciliation safety boundary', () => {
  it('is one hardened shared procedure used by the single manual admin route', () => {
    expect(migration).toContain('CREATE FUNCTION order_reconciliation_api.reconcile_parent_order')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, order_reconciliation_api')
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toContain('pg_advisory_xact_lock')
    expect(migration).not.toMatch(/\bEXECUTE\s+(?:format|'|")/i)
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION[\s\S]+FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions/)
    const worker = source('admin/worker.ts')
    expect(worker.match(/app\.post\(['"]\/api\/admin\/actions\/orders\/:orderId\/resync/g)).toHaveLength(1)
  })

  it('allows only provisional cashback mutations and preserves settled snapshots', () => {
    const updates = [...migration.matchAll(/UPDATE public\.cashback_items[\s\S]+?;/g)].map((match) => match[0])
    expect(updates).toHaveLength(3)
    expect(updates.every((statement) => /ci\.state='(?:pending|settled_waiting_withdrawal)'/.test(statement))).toBe(true)
    expect(migration).not.toMatch(/SET\s+(?:cashback_amount|source_commission)[\s\S]+ci\.state\s+IN\s*\('available','reserved_for_withdrawal','paid'\)/i)
    expect(migration).toContain('provider_invalid_committed_cashback')
    expect(migration).toContain('provider_commission_differs_from_snapshot')
  })

  it('makes notifications and audit part of the database transaction', () => {
    expect(migration).toContain('INSERT INTO public.customer_notification_outbox')
    expect(migration).toContain("'order_detected'")
    expect(migration).toContain("'order_settled'")
    expect(migration).toContain("'order_invalid'")
    expect(migration).toContain('ON CONFLICT (dedupe_key) DO NOTHING')
    expect(migration).toContain('INSERT INTO order_reconciliation_api.order_reconciliation_events')
  })

  it('keeps application roles least privileged and fixes only the funding read gap', () => {
    expect(migration).toContain('GRANT SELECT ON public.funding_batch_items TO admin_readonly')
    expect(migration).toContain('GRANT UPDATE (id) ON public.funding_batch_items, public.withdrawal_request_items')
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]+TO admin_readonly/i)
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]+TO admin_actions/i)
    expect(migration).not.toMatch(/GRANT\s+EXECUTE[^;]+TO admin_actions/i)
  })

  it('uses exact numeric settlement decisions and strict provider freshness', () => {
    expect(migration).toContain('estimated_finished_commission * ci.customer_share_bps / 10000')
    expect(migration).toContain("^\\d{1,30}(\\.\\d{1,12})?$")
    expect(migration).toContain('last_synced_at < EXCLUDED.last_synced_at')
    expect(source('src/orders/reconciliation.ts')).not.toMatch(/parseFloat|toFixed|Math\.round/)
  })

  it('adds safe consistency fields and a guarded finance-only control', () => {
    const readModel = source('admin/server/read-service.ts')
    const app = source('admin/app/AdminApp.tsx')
    expect(readModel).toContain('Provider reversal requires financial reconciliation')
    expect(readModel).toContain('financialLockLevel')
    expect(readModel).toContain('lastSyncedAt')
    expect(app).toContain('Exact parent or sub-order ID')
    expect(app).toContain('OrderResyncAction')
  })
})
