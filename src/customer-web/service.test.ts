import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { UserUsdCashbackBalance } from '../cashback/balance'
import type { CustomerWithdrawalHistoryItem } from '../telegram/history'
import type { CustomerOrderHistoryItem } from '../telegram/history'
import {
  addExactDecimals,
  getCustomerWebAccount,
  getCustomerWebCashback,
  getCustomerWebDashboard,
  getCustomerWebOrders,
  getCustomerWebWithdrawals,
  type CustomerWebEnv,
  type CustomerWebServiceDependencies,
} from './service'

const env = { DATABASE_URL: 'unused' } as CustomerWebEnv

const balance: UserUsdCashbackBalance = {
  pendingUsd: '0.10',
  waitingForFundingUsd: '9007199254740993.21',
  availableUsd: '18.43',
  reservedForWithdrawalUsd: '2.03',
  paidUsd: '7.50',
  minimumWithdrawalUsd: '5.00',
  canRequestWithdrawal: true,
  remainingToMinimumUsd: '0',
  excludedNonUsdItemCount: 1,
}

function dependencies(): CustomerWebServiceDependencies {
  return {
    getDestination: async () => ({ code: 'DZ', confirmed: true, confirmedAt: new Date(0), providerSupported: true }),
    getBalance: async () => balance,
    getCounts: async () => ({ trackedOrderCount: 2, withdrawalCount: 1 }),
    getEstimatedEarnings: async () => '0.075',
    getOrders: async (userId, page, locale, _env, limit) => ({
      page,
      totalPages: 1,
      total: 1,
      items: [{
        orderId: `provider-order-secret-${userId}-9842`,
        date: locale === 'ar' ? '٠٣ أكتوبر ٢٠٢٦' : '03 Oct 2026',
        status: 'mixed' as const,
        items: [
          { status: 'pending' as const, amount: '0.10', receiptConfirmed: true },
          { status: 'available' as const, amount: '18.43' },
        ],
        summary: { pending: '0.10', waitingForFunding: '0.20', available: '18.43' },
      }].slice(0, limit),
    }),
    getWithdrawals: async () => [{
      amountUsd: '18.43',
      status: 'paid',
      method: 'usdt_wallet',
      network: 'TRC20',
      destination: 'sensitive-wallet-address',
      requestedDate: '03 Oct 2026',
      allocations: [{
        method: 'USDT', amountUsd: '10.00', destination: 'other-secret', context: 'TRC20',
      }],
    } satisfies CustomerWithdrawalHistoryItem],
  }
}

function dependenciesWithOrders(items: CustomerOrderHistoryItem[]) {
  const base = dependencies()
  const getOrders = vi.fn(async (userId: number, page: number) => ({
    items,
    page,
    totalPages: 1,
    total: items.length,
  }))
  return { dependencies: { ...base, getOrders } satisfies CustomerWebServiceDependencies, getOrders }
}

describe('customer web read models', () => {
  it('adds exact decimal strings without floating-point arithmetic', () => {
    expect(addExactDecimals('9007199254740993.21', '0.10', '2.03')).toBe('9007199254740995.34')
  })

  it('builds dashboard, cashback and account values from authoritative shared readers', async () => {
    const deps = dependencies()
    const dashboard = await getCustomerWebDashboard(42, 'ar', env, deps)
    expect(dashboard.balance).toMatchObject({
      availableUsd: '18.43',
      processingUsd: '9007199254740995.34',
      totalUsd: '9007199254741013.77',
      paidUsd: '7.50',
      minimumWithdrawalUsd: '5.00',
    })
    expect(dashboard.counts).toEqual({ trackedOrderCount: 2, withdrawalCount: 1 })
    expect(dashboard.estimatedEarningsUsd).toBe('0.075')
    expect((await getCustomerWebCashback(42, 'ar', env, deps)).balance.totalUsd).toBe('9007199254741013.77')
    expect((await getCustomerWebAccount(42, 'ar', env, deps))).toMatchObject({
      locale: 'ar', counts: { trackedOrderCount: 2, withdrawalCount: 1 },
    })
  })

  it('keeps exact provisional dashboard earnings separate from authoritative balances', async () => {
    const deps = dependencies()
    deps.getEstimatedEarnings = async () => addExactDecimals('0.075', '0.03', '0.003')
    const dashboard = await getCustomerWebDashboard(42, 'en', env, deps)
    expect(dashboard.estimatedEarningsUsd).toBe('0.108')
    expect(dashboard.balance.availableUsd).toBe('18.43')
    expect(dashboard.balance.processingUsd).toBe('9007199254740995.34')
  })

  it('shows the full owner-scoped parent order identifier and removes raw lifecycle vocabulary', async () => {
    const result = await getCustomerWebOrders(42, 'ar', 1, 5, env, dependencies())
    const serialized = JSON.stringify(result)
    expect(result.items[0]).toMatchObject({
      merchant: 'AliExpress', reference: 'provider-order-secret-42-9842', status: 'mixed',
    })
    expect(serialized).toContain('provider-order-secret-42-9842')
    expect(serialized).not.toContain('waiting_for_funding')
    expect(serialized).not.toContain('reserved_for_withdrawal')
    expect(serialized).not.toContain('Buyer Confirmed Receipt')
    expect(serialized).not.toContain('Completed Settlement')
    expect(serialized).not.toContain('receiptConfirmed')
    expect(result.items[0].items[0].milestone).toEqual({ type: 'step', step: 3 })
  })

  it.each([
    ['awaiting parent with no children', 'awaiting_order', [], 'awaiting_order'],
    ['one pending child', 'pending', [{ status: 'pending', amount: '2.00' }], 'tracking'],
    ['multiple available children', 'mixed', [{ status: 'available', amount: '1.50' }, { status: 'available', amount: '2.00' }], 'available'],
    ['available and pending children', 'mixed', [{ status: 'available', amount: '1.50' }, { status: 'pending', amount: '2.00' }], 'mixed'],
    ['available and ineligible children', 'mixed', [{ status: 'available', amount: '1.50' }, { status: 'non_eligible' }], 'mixed'],
    ['paid and pending children', 'mixed', [{ status: 'paid', amount: '1.50' }, { status: 'pending', amount: '2.00' }], 'mixed'],
  ] as const)('derives an honest parent state for %s', async (_name, claimStatus, items, expectedStatus) => {
    const fixture: CustomerOrderHistoryItem = {
      orderId: '90071992547409931234', date: '08 Oct 2026', status: claimStatus,
      items: items.map((item) => ({ ...item })),
      summary: { available: '1.50', pending: '2.00' },
    }
    const { dependencies: deps } = dependenciesWithOrders([fixture])
    const result = await getCustomerWebOrders(42, 'en', 1, 5, env, deps)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].status).toBe(expectedStatus)
    expect(result.items[0].items).toHaveLength(items.length)
  })

  it.each([
    ['awaiting order', 'awaiting_order', undefined, 'awaiting_order', { type: 'step', step: 1 }],
    ['pending with payment only', 'pending', false, 'pending', { type: 'step', step: 2 }],
    ['pending with receipt confirmed', 'pending', true, 'pending', { type: 'step', step: 3 }],
    ['settlement provider fact without financial settlement', 'pending', true, 'pending', { type: 'step', step: 3 }],
    ['cashback settled despite provider receipt evidence', 'pending', true, 'waiting_for_funding', { type: 'step', step: 4 }],
    ['cashback available despite provider receipt evidence', 'pending', true, 'available', { type: 'step', step: 5 }],
    ['cashback reserved for withdrawal despite provider receipt evidence', 'pending', true, 'reserved_for_withdrawal', { type: 'step', step: 6 }],
    ['cashback paid despite provider receipt evidence', 'pending', true, 'paid', { type: 'step', step: 7 }],
    ['verification expired', 'expired_unverified', undefined, undefined, { type: 'exception', reason: 'verification_expired' }],
    ['not eligible', 'pending', undefined, 'non_eligible', { type: 'exception', reason: 'not_eligible' }],
    ['cashback reversed', 'pending', undefined, 'reversed', { type: 'exception', reason: 'reversed' }],
  ] as const)('derives UI milestone for %s without inventing stored states', async (_name, claimStatus, receiptConfirmed, itemStatus, expected) => {
    const fixture: CustomerOrderHistoryItem = {
      orderId: 'order-123', date: '19 Oct 2026', status: claimStatus as CustomerOrderHistoryItem['status'],
      items: itemStatus ? [{
        status: itemStatus as NonNullable<CustomerOrderHistoryItem['items']>[number]['status'],
        ...(typeof receiptConfirmed === 'boolean' ? { receiptConfirmed } : {}),
      }] : [],
    }
    const { dependencies: deps } = dependenciesWithOrders([fixture])
    const [order] = (await getCustomerWebOrders(42, 'en', 1, 5, env, deps)).items
    expect(order.milestone).toEqual(expected)
    if (order.items.length) expect(order.items[0].milestone).toEqual(expected)
    else expect(order.items).toEqual([])
  })

  it('keeps mixed parent orders safe while deriving each child stage independently', async () => {
    const fixture: CustomerOrderHistoryItem = {
      orderId: 'order-mixed', date: '19 Oct 2026', status: 'mixed',
      items: [
        { status: 'pending' },
        { status: 'pending', receiptConfirmed: true },
        { status: 'available', amount: '0.08' },
      ],
    }
    const { dependencies: deps } = dependenciesWithOrders([fixture])
    const [order] = (await getCustomerWebOrders(42, 'en', 1, 5, env, deps)).items
    expect(order.milestone).toEqual({ type: 'mixed' })
    expect(order.items.map((item) => item.milestone)).toEqual([
      { type: 'step', step: 2 }, { type: 'step', step: 3 }, { type: 'step', step: 5 },
    ])
  })

  it('keeps independently settling children and exact available/pending groups separate', async () => {
    const fixture: CustomerOrderHistoryItem = {
      orderId: '90071992547409931234', date: '08 Oct 2026', status: 'mixed',
      items: [
        { status: 'available', amount: '9007199254740993.21' },
        { status: 'available', amount: '0.10' },
        { status: 'waiting_for_funding', amount: '2.03' },
        { status: 'paid', amount: '4.00' },
      ],
      summary: { available: '9007199254740993.31', waitingForFunding: '2.03', paid: '4.00' },
    }
    const { dependencies: deps } = dependenciesWithOrders([fixture])
    const [order] = (await getCustomerWebOrders(42, 'en', 1, 5, env, deps)).items
    expect(order.summary).toEqual({
      availableUsd: '9007199254740993.31',
      confirmedPendingUsd: '2.03',
      withdrawnUsd: '4.00',
    })
    expect(order.items.map((item) => item.status)).toEqual(['available', 'available', 'waiting_for_funding', 'paid'])
  })

  it('keeps the canonical user as the owner scope, returns the full parent ID, and never returns sub-order identifiers', async () => {
    const fixture: CustomerOrderHistoryItem = {
      orderId: 'secret-parent-for-user-77-4321', date: '08 Oct 2026', status: 'available',
      items: [{ status: 'available', amount: '1.50' }], summary: { available: '1.50' },
    }
    const { dependencies: deps, getOrders } = dependenciesWithOrders([fixture])
    const result = await getCustomerWebOrders(77, 'fr', 1, 5, env, deps)
    expect(getOrders).toHaveBeenCalledWith(77, 1, 'fr', env, 5)
    expect(JSON.stringify(result)).toContain('secret-parent-for-user-77-4321')
    expect(JSON.stringify(result)).not.toMatch(/sub_order_id|providerReportedAmount|affiliate_orders|cashback_items|awaiting_order/)
    const source = readFileSync('src/history/service.ts', 'utf8')
    expect(source).toContain('.where(eq(cashbackClaims.userId, userId))')
    expect(source).toContain('inArray(cashbackItems.claimId, claims.map((claim) => claim.id))')
  })

  it('contains no floating-point money aggregation', () => {
    const source = readFileSync('src/customer-web/service.ts', 'utf8')
    expect(source).not.toMatch(/parseFloat|Number\([^)]*(?:amount|cashback|Usd)/)
    expect(source).toContain('BigInt')
  })

  it('omits payout destinations and maps withdrawal states for customers', async () => {
    const result = await getCustomerWebWithdrawals(42, 'en', env, dependencies())
    expect(result.items).toEqual([{
      amountUsd: '18.43', status: 'paid', method: 'split', requestedDate: '03 Oct 2026',
    }])
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('sensitive-wallet-address')
    expect(serialized).not.toContain('other-secret')
  })
})
