import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  customerOrderItem,
  multiplyExactDecimalByBasisPoints,
  parentStatus,
  summaryForItems,
  type CustomerOrderItemRow,
} from './service'

function row(overrides: Partial<CustomerOrderItemRow> = {}): CustomerOrderItemRow {
  return {
    claimId: 1,
    state: 'pending',
    amount: null,
    currency: null,
    customerShareBps: 3000,
    providerStatus: 'Payment Completed',
    providerEstimatedCommission: '0.25',
    providerCurrency: 'USD',
    ...overrides,
  }
}

describe('provisional customer cashback estimates', () => {
  it('calculates the configured 30 percent share exactly without binary floating point', () => {
    expect(multiplyExactDecimalByBasisPoints('0.25', 3000)).toBe('0.075')
    expect(multiplyExactDecimalByBasisPoints('1.00', 3000)).toBe('0.3')
    expect(multiplyExactDecimalByBasisPoints('10.00', 3000)).toBe('3')
    expect(multiplyExactDecimalByBasisPoints('0.01', 3000)).toBe('0.003')
    expect(multiplyExactDecimalByBasisPoints('9007199254740993.123456789012', 3000))
      .toBe('2702159776422297.9370370367036')
    const source = readFileSync('src/history/service.ts', 'utf8')
    expect(source).not.toMatch(/parseFloat|Number\([^)]*(?:commission|estimated|amount)/i)
  })

  it('shows an estimate for provider-backed Payment Completed while keeping authoritative amount absent', () => {
    expect(customerOrderItem(row())).toEqual({ status: 'pending', estimatedAmount: '0.075' })
  })

  it('reduces Buyer Confirmed Receipt to a customer-safe fact and keeps its estimate', () => {
    expect(customerOrderItem(row({ providerStatus: 'Buyer Confirmed Receipt' }))).toEqual({
      status: 'pending', estimatedAmount: '0.075', receiptConfirmed: true,
    })
  })

  it('reduces Completed Settlement to receipt confirmation without calling it financially settled', () => {
    expect(customerOrderItem(row({ providerStatus: 'Completed Settlement' }))).toEqual({
      status: 'pending', receiptConfirmed: true,
    })
  })

  it('does not let provider receipt evidence override a financial cashback item state', () => {
    for (const state of ['settled_waiting_withdrawal', 'available', 'reserved_for_withdrawal', 'paid']) {
      expect(customerOrderItem(row({ state, providerStatus: 'Buyer Confirmed Receipt' }))).not.toHaveProperty('receiptConfirmed')
    }
  })

  it('aggregates multiple child estimates once with exact decimal arithmetic', () => {
    const items = [
      customerOrderItem(row({ claimId: 1, providerEstimatedCommission: '0.25' })),
      customerOrderItem(row({ claimId: 1, providerEstimatedCommission: '0.10' })),
      customerOrderItem(row({ claimId: 1, providerEstimatedCommission: '0.05' })),
    ]
    expect(summaryForItems(items)).toEqual({ estimated: '0.12' })
  })

  it('replaces the estimate with the authoritative settled snapshot once settlement exists', () => {
    const item = customerOrderItem(row({
      state: 'settled_waiting_withdrawal',
      amount: '0.075',
      currency: 'USD',
      providerStatus: 'Completed Settlement',
    }))
    expect(item).toEqual({ status: 'waiting_for_funding', amount: '0.075' })
    expect(summaryForItems([item])).toEqual({ waitingForFunding: '0.075' })
  })

  it('removes provisional estimates after provider invalidation without creating money', () => {
    expect(customerOrderItem(row({ state: 'cancelled', providerStatus: 'Invalid' })))
      .toEqual({ status: 'non_eligible' })
    expect(customerOrderItem(row({ state: 'reversed', providerStatus: 'Invalid' })))
      .toEqual({ status: 'reversed' })
  })

  it.each(['available', 'reserved_for_withdrawal', 'paid'])(
    'never overlays an estimate onto protected %s money',
    (state) => {
      expect(customerOrderItem(row({
        state,
        amount: '0.075',
        currency: 'USD',
        providerStatus: 'Payment Completed',
      }))).toEqual({
        status: state === 'reserved_for_withdrawal' ? 'reserved_for_withdrawal' : state,
        amount: '0.075',
      })
    },
  )

  it('takes the share snapshot from the authoritative reconciliation item instead of a UI constant', () => {
    expect(customerOrderItem(row({ customerShareBps: 3000 })).estimatedAmount).toBe('0.075')
    expect(customerOrderItem(row({ customerShareBps: 2500 })).estimatedAmount).toBe('0.0625')
    const reconciliation = readFileSync('src/orders/reconciliation.ts', 'utf8')
    expect(reconciliation).toContain('getCashbackBusinessConfig')
    expect(reconciliation).toContain('business.customerCommissionShareBps')
  })

  it('defines one owner-scoped exact aggregate that excludes every authoritative or ineligible state', () => {
    const source = readFileSync('src/history/service.ts', 'utf8')
    expect(source).toContain('sum(ao.estimated_paid_commission * ci.customer_share_bps / 10000)')
    expect(source).toContain("cc.user_id = ${userId}")
    expect(source).toContain("ci.state = 'pending'")
    expect(source).toContain('ci.cashback_amount is null')
    expect(source).toContain("ao.order_status in ('Payment Completed', 'Buyer Confirmed Receipt')")
    expect(source).not.toMatch(/parseFloat|toFixed/)
  })

  it('keeps parent lifecycle distinctions and reports genuinely different child states as mixed', () => {
    expect(parentStatus('awaiting_order', [])).toBe('awaiting_order')
    expect(parentStatus('pending', [customerOrderItem(row())])).toBe('pending')
    expect(parentStatus('pending', [
      customerOrderItem(row()),
      customerOrderItem(row({ state: 'available', amount: '0.075', currency: 'USD' })),
    ])).toBe('mixed')
  })
})
