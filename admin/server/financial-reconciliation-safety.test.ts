import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read=(path:string)=>readFileSync(resolve(path),'utf8')
const migration=read('drizzle/0038_financial_reconciliation_queue.sql')
const center=read('drizzle/0061_financial_reconciliation_center.sql')
const worker=read('admin/worker.ts')
const action=read('admin/server/financial-reconciliation-actions.ts')
const page=read('admin/app/FinancialReconciliationActions.tsx')
const scheduled=read('src/jobs/scheduled.ts')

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
    expect(action).toContain('admin_actions_api.review_financial_reconciliation_finding')
    expect(action).not.toMatch(/INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM/i)
    expect(worker).toContain("hasCapability(actor,'financial_reconciliation_review')")
    expect(page).toContain('NO CUSTOMER BALANCE CHANGE WILL BE PERFORMED.')
  })
  it('generalizes the queue without becoming a financial repair engine',()=>{
    for(const category of ['provider_order','cashback_math','funding','withdrawal','split_payout','terminal_immutability'])expect(center).toContain(category)
    for(const status of ['open','acknowledged','resolved'])expect(center).toContain(status)
    for(const resolution of ['system_cleared','external_verified','false_positive'])expect(center).toContain(resolution)
    expect(center).toContain('financial_reconciliation_current_findings')
    expect(center).toContain('financial_reconciliation_fingerprint_unique')
    expect(center).toContain("status='open',resolution_kind=NULL,resolved_at=NULL")
    expect(center).toContain("resolution_kind='system_cleared'")
    expect(center).not.toMatch(/UPDATE\s+public\.(cashback_items|funding_batches|funding_batch_items|withdrawal_requests|withdrawal_payout_allocations)/i)
  })
  it('uses fixed-path least-privilege functions and explicit Finance visibility',()=>{
    expect(center).toMatch(/scan_financial_reconciliation_findings[\s\S]+SECURITY DEFINER[\s\S]+SET search_path=pg_catalog,order_reconciliation_api/)
    expect(center).toMatch(/review_financial_reconciliation_finding[\s\S]+SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api/)
    expect(center).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.review_financial_reconciliation_finding[\s\S]+FROM PUBLIC,admin_readonly,bot_replacement_actions/)
    expect(worker).toContain("hasCapability(actor,'financial_reconciliation_view')")
  })
  it('temporarily reacquires and then revokes the dedicated reconciliation owner role',()=>{
    const grant='GRANT order_reconciliation_data_owner TO neondb_owner;'
    const revoke='REVOKE order_reconciliation_data_owner FROM neondb_owner;'
    expect(center).toContain(grant)
    expect(center).toContain(revoke)
    expect(center.indexOf(grant)).toBeLessThan(center.indexOf('ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts'))
    expect(center.lastIndexOf(revoke)).toBeGreaterThan(center.lastIndexOf('GRANT SELECT,INSERT ON order_reconciliation_api.order_financial_reconciliation_reviews'))
  })
  it('covers the approved finding families from one canonical read model',()=>{
    for(const code of [
      'provider_invalid_after_funding','commission_reduced_after_funding','settlement_currency_changed_after_funding',
      'parent_sub_order_identity_mismatch','tracking_or_country_identity_mismatch','provider_observation_missing',
      'missing_committed_snapshot_fields','invalid_customer_share_snapshot','committed_cashback_formula_mismatch','invalid_committed_financial_value',
      'available_without_confirmed_funding','incompatible_funded_mapping','funding_batch_total_mismatch','duplicate_active_funding_mapping',
      'reserved_without_single_active_withdrawal','available_item_mapped_active_withdrawal','active_withdrawal_mapped_total_mismatch','terminal_withdrawal_cashback_state_mismatch',
      'effective_allocation_total_mismatch','paid_allocation_missing_payout_evidence','payout_evidence_on_non_paid_allocation',
      'all_effective_legs_paid_parent_not_finalized','parent_paid_before_all_effective_legs_paid','broken_allocation_replacement_chain',
      'failed_effective_allocation_awaiting_action','committed_snapshot_changed_after_boundary',
      'cancelled_or_reversed_still_financially_active','impossible_terminal_lifecycle_fields','settled_waiting_funding_stale',
    ]) expect(center).toContain(code)
    expect(center).not.toMatch(/::(?:real|double precision)|\bfloat\d*\b/i)
  })
  it('attaches the metadata-only scan to the existing invalid schedule without adding a cron',()=>{
    expect(scheduled).toContain("scan_financial_reconciliation_findings('scheduled_invalid')")
    expect(scheduled).toContain("export const PAYMENT_DISCOVERY_CRON = '*/30 * * * *'")
    expect(scheduled).toContain("export const LIFECYCLE_SYNC_CRON = '7 */3 * * *'")
    expect(scheduled).toContain("export const INVALID_RECONCILIATION_CRON = '23 3 * * *'")
    expect((scheduled.match(/export const .*_CRON =/g)||[])).toHaveLength(3)
  })
})
