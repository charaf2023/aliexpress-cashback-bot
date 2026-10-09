import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ADMIN_ORDER_STATUSES,
  ADMIN_WITHDRAWAL_STATUSES,
  listNotifications,
  getUserDetail,
  listCustomerSupportSection,
  CUSTOMER_SUPPORT_SECTIONS,
  mapDashboardMetrics,
  mapOrderRow,
  maskIdentifier,
} from './read-service'

describe('admin read service safety', () => {
  it('masks customer and payout identifiers without exposing short values', () => {
    expect(maskIdentifier('123456789')).toBe('\u2022\u2022\u2022\u20226789')
    expect(maskIdentifier('12')).toBe('\u2022\u2022\u2022\u2022\u2022\u202212')
    expect(maskIdentifier(null)).toBe('Unavailable')
  })

  it('reads typed business settings and history from the safe database views', () => {
    const source = readFileSync(fileURLToPath(new URL('./read-service.ts', import.meta.url)), 'utf8')
    expect(source).toContain('export async function getReadOnlySettings')
    expect(source).toContain('admin_actions_api.business_setting_current_safe')
    expect(source).toContain('admin_actions_api.business_setting_history_safe')
    expect(source).not.toContain('CUSTOMER_COMMISSION_SHARE_PERCENT')
    expect(source).not.toContain('CUSTOMER_MIN_WITHDRAWAL_USD')
  })

  it('contains SELECT queries only and preserves exact PostgreSQL numeric results as text', () => {
    const source = readFileSync(fileURLToPath(new URL('./read-service.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/\b(insert|update|delete|upsert|alter|drop|truncate|create\s+table)\b/i)
    expect(source).toContain("source_currency = 'USD'")
    expect(source).toContain('settled_waiting_withdrawal')
    expect(source).toContain('reserved_for_withdrawal')
    expect(source).toMatch(/coalesce\(sum\([^)]+\)[\s\S]*?0\)::text/i)
    expect(source).toContain('all_currency_count')
    expect(source).toContain('usd_item_count')
    expect(source).toContain('gross_withdrawal_amount::text')
    expect(source).toContain('eligibility_cutoff_at')
  })

  it('supports only actual claim and withdrawal status filters', () => {
    expect(ADMIN_ORDER_STATUSES).toEqual([
      'awaiting_order', 'pending', 'cancelled', 'expired_unverified',
    ])
    expect(ADMIN_WITHDRAWAL_STATUSES).toEqual([
      'requested', 'processing', 'paid', 'rejected', 'cancelled', 'failed',
    ])
  })

  it('preserves reserved cashback and all exact decimal strings in mapped totals', () => {
    expect(mapDashboardMetrics({
      customers: 2,
      parent_orders: 3,
      pending_usd: '1.2000',
      waiting_usd: '2.3456789',
      available_usd: '3',
      reserved_usd: '999999999999999999.995',
      active_withdrawals: 1,
      notification_queue: 0,
    }).reservedUsd).toBe('999999999999999999.995')

    expect(mapOrderRow({
      order_id: '9900000000000001',
      telegram_user_id: '100000001',
      claimed_at: '2026-08-01T00:00:00.000Z',
      status: 'pending',
      affiliate_order_count: 1,
      item_count: 4,
      pending_usd: '1.2000',
      waiting_usd: '2.3456789',
      available_usd: '3',
      reserved_usd: '4.00000001',
      paid_usd: '5',
      provider_amount_usd: '3.58',
      provider_estimated_commission_usd: '0.25',
      estimated_customer_cashback_usd: '0.075',
      commission_rates: '7.00%',
    })).toMatchObject({
      pendingUsd: '1.2000',
      waitingFundingUsd: '2.3456789',
      availableUsd: '3',
      reservedUsd: '4.00000001',
      paidUsd: '5',
      providerAmountUsd: '3.58',
      providerEstimatedCommissionUsd: '0.25',
      estimatedCustomerCashbackUsd: '0.075',
      commissionRates: ['7.00%'],
    })
  })

  it('keeps notification payloads and raw delivery errors out of DTO mapping', () => {
    const source = listNotifications.toString()
    expect(source).not.toContain('payload')
    expect(source).not.toContain('lastError')
    expect(source).toContain('failureCategory')
    expect(source).toContain('staleLock')
  })

  it('derives customer balances only from exact per-currency cashback state sums',()=>{
    const detail=getUserDetail.toString()
    expect(detail).toContain('group by ci.source_currency,ci.state')
    expect(detail).toContain('coalesce(sum(ci.cashback_amount),0)::text')
    expect(detail).toContain("ci.state='available'")
    expect(detail).toContain("ci.state='reserved_for_withdrawal'")
    expect(detail).toContain("ci.state='paid'")
    expect(detail).not.toMatch(/parseFloat|Number\s*\(/)
    expect(CUSTOMER_SUPPORT_SECTIONS).toEqual(['orders','cashback','funding','withdrawals','notifications','reconciliation','timeline'])
    expect(listCustomerSupportSection.toString()).toContain('notification_acknowledgements_safe')
  })

  it('keeps the unified support read model destination- and payload-free',()=>{
    const source=readFileSync(fileURLToPath(new URL('./read-service.ts',import.meta.url)),'utf8')
    const sectionSource=source.slice(source.indexOf('export async function listCustomerSupportSection'),source.indexOf('export async function listNotifications'))
    expect(sectionSource).not.toMatch(/destination_data|wallet_address|phone_number|n\.payload|select\s+payload/i)
    expect(sectionSource).toContain('order_financial_reconciliation_conflicts_safe')
    expect(sectionSource).toContain('withdrawal_allocation_supersession_safe')
    expect(sectionSource).toContain('limit ${input.limit} offset ${skip}')
  })
})
