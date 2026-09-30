import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read=(path:string)=>readFileSync(resolve(path),'utf8')
const migration=read('drizzle/0038_financial_reconciliation_queue.sql')
const worker=read('admin/worker.ts')
const action=read('admin/server/financial-reconciliation-actions.ts')
const page=read('admin/app/FinancialReconciliationActions.tsx')

describe('financial reconciliation queue safety boundary',()=>{
  it('creates durable deduplicated conflicts from the shared reconciliation transaction',()=>{
    expect(migration).toContain('UNIQUE (cashback_item_id, conflict_type)')
    expect(migration).toContain('AFTER INSERT ON order_reconciliation_api.order_reconciliation_events')
    expect(migration).toContain('last_observed_at=p_observed_at')
    expect(migration).toContain("WHEN v_existing.review_status='resolved_external' THEN 'open'")
  })
  it('limits detection to committed cashback and never changes financial records',()=>{
    expect(migration).toContain("ci.state IN ('available','reserved_for_withdrawal','paid')")
    expect(migration).not.toMatch(/UPDATE\s+public\.(?:cashback_items|cashback_claims|funding_batches|withdrawal_requests|withdrawal_request_items)/i)
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.(?:cashback_items|funding_batches|withdrawal_requests)/i)
    expect(migration).not.toMatch(/sendMessage|TELEGRAM_BOT_TOKEN|externalPayment|\bfetch\(/i)
  })
  it('uses exact PostgreSQL comparison and safe fixed-path SECURITY DEFINER procedures',()=>{
    expect(migration).toContain('provider_cashback_equivalent - c.committed_cashback_amount')
    expect(migration.match(/SECURITY DEFINER/g)?.length).toBe(3)
    expect(migration).toContain('SET search_path = pg_catalog, order_reconciliation_api')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).not.toMatch(/\bEXECUTE\s+(?:format|'|")/i)
    expect(migration).toContain('OWNER TO admin_action_executor')
  })
  it('keeps application writes behind finance review function grants',()=>{
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.review_order_financial_reconciliation_conflict[\s\S]+?FROM PUBLIC, admin_readonly, bot_replacement_actions/)
    expect(migration).toMatch(/GRANT SELECT ON order_reconciliation_api\.order_financial_reconciliation_conflicts_safe TO admin_readonly/)
    expect(migration).toMatch(/GRANT SELECT ON order_reconciliation_api\.order_financial_reconciliation_reviews_safe TO admin_readonly/)
    expect(action).toContain('admin_actions_api.review_order_financial_reconciliation_conflict')
    expect(action).not.toMatch(/INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM/i)
    expect(worker).toContain("hasCapability(actor,'financial_reconciliation_review')")
    expect(page).toContain('NO CUSTOMER BALANCE CHANGE WILL BE PERFORMED.')
  })
})
