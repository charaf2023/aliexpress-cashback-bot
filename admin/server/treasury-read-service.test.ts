import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { requiredRoles } from './action-security'
import { parseTreasuryCurrency } from './treasury-read-service'

const source=readFileSync('admin/server/treasury-read-service.ts','utf8')
const analytics=readFileSync('admin/server/analytics-read-service.ts','utf8')
const worker=readFileSync('admin/worker.ts','utf8')

describe('canonical Treasury read model',()=>{
  it('validates only bounded currency identifiers',()=>{
    expect(parseTreasuryCurrency(null)).toBeNull()
    expect(parseTreasuryCurrency('usd')).toBe('USD')
    expect(parseTreasuryCurrency('USDT')).toBe('USDT')
    expect(parseTreasuryCurrency("USD' or true--")).toBeUndefined()
  })
  it('implements the approved disjoint lifecycle equations per currency',()=>{
    expect(source).toContain("filter(where ci.state in ('available','reserved_for_withdrawal'))")
    expect(source).toContain("filter(where ci.state in ('settled_waiting_withdrawal','available','reserved_for_withdrawal'))")
    expect(source).toContain("filter(where ci.state='paid')")
    expect(source).toContain("ci.state='pending'")
    expect(source).toContain("ci.source_currency=c.currency")
  })
  it('uses stored snapshots and exact PostgreSQL arithmetic for economics',()=>{
    expect(source).toContain('sum(ci.source_commission)')
    expect(source).toContain('sum(ci.cashback_amount)')
    expect(source).toContain('sum(ci.source_commission-ci.cashback_amount)')
    expect(source).toContain('ci.customer_share_bps/10000')
    expect(source).not.toContain('customer_share_bps = 3000')
    expect(source).not.toMatch(/parseFloat|toFixed|Math\.round/)
  })
  it('calculates provisional economics from eligible pending estimates without hard-coded share rates',()=>{
    expect(source).toContain('sum(ao.estimated_paid_commission)::text estimated_aliexpress_commission')
    expect(source).toContain('sum(ao.estimated_paid_commission*ci.customer_share_bps/10000)::text estimated_customer_cashback')
    expect(source).toContain('sum(ao.estimated_paid_commission-(ao.estimated_paid_commission*ci.customer_share_bps/10000))::text estimated_cashly_gross_share')
    expect(source).toContain("ci.state='pending' and ci.cashback_amount is null")
    expect(source).not.toContain('customer_share_bps = 3000')
  })
  it('keeps current snapshot outside all reporting-period predicates',()=>{
    const snapshotBlock=source.slice(source.indexOf('with currencies as ('),source.indexOf('getCanonicalTreasuryPeriodEconomics(start,end'))
    expect(snapshotBlock).not.toContain('settled_at>=${start}')
    expect(snapshotBlock).not.toContain('paid_at>=${start}')
  })
  it('keeps partial paid legs reserved until the parent state changes',()=>{
    expect(source).toContain("a.state='paid' and wr.status<>'paid'")
    expect(source).not.toMatch(/reserved_liability[^\n]+allocation/i)
  })
  it('returns aggregate invariant counts without payout destination or customer PII',()=>{
    for(const check of ['committed_formula_mismatch','available_missing_funding','reserved_mapping_mismatch','active_withdrawal_sum_mismatch','split_allocation_sum_mismatch','paid_parent_reserved_item','released_parent_reserved_item','funding_batch_total_mismatch','duplicate_funding_mapping','invalid_lifecycle_fields'])expect(source).toContain(check)
    expect(source).not.toMatch(/wallet_address|phone_number|destination_data|actor_email|telegram_user_id/)
  })
  it('shares canonical settlement economics with Business Analytics',()=>{
    expect(analytics).toContain("import { getCanonicalTreasuryPeriodEconomics } from './treasury-read-service'")
    expect(analytics).toContain('currentEconomics.grossProviderCommission')
    expect(analytics).toContain('currentEconomics.customerCashbackCost')
  })
  it('authorizes exactly Finance and inherited Owner at the HTTP boundary',()=>{
    expect(requiredRoles('business_analytics_view')).toEqual(['finance','owner'])
    expect(worker).toContain("app.get('/api/admin/treasury'")
    expect(worker).toContain("hasCapability(c.get('actionActor'),'business_analytics_view')")
  })
})
