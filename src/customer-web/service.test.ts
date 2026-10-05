import { describe, expect, it } from 'vitest'
import type { UserUsdCashbackBalance } from '../cashback/balance'
import type { CustomerWithdrawalHistoryItem } from '../telegram/history'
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
    getOrders: async (userId, page, locale, _env, limit) => ({
      page,
      totalPages: 1,
      total: 1,
      items: [{
        orderId: `provider-order-secret-${userId}-9842`,
        date: locale === 'ar' ? '٠٣ أكتوبر ٢٠٢٦' : '03 Oct 2026',
        status: 'mixed' as const,
        items: [
          { status: 'pending' as const, amount: '0.10' },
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
    expect((await getCustomerWebCashback(42, 'ar', env, deps)).balance.totalUsd).toBe('9007199254741013.77')
    expect((await getCustomerWebAccount(42, 'ar', env, deps))).toMatchObject({
      locale: 'ar', counts: { trackedOrderCount: 2, withdrawalCount: 1 },
    })
  })

  it('masks provider order identifiers and removes raw lifecycle vocabulary', async () => {
    const result = await getCustomerWebOrders(42, 'ar', 1, 5, env, dependencies())
    const serialized = JSON.stringify(result)
    expect(result.items[0]).toMatchObject({
      merchant: 'AliExpress', reference: '••••9842', status: 'mixed',
    })
    expect(serialized).not.toContain('provider-order-secret')
    expect(serialized).not.toContain('waiting_for_funding')
    expect(serialized).not.toContain('reserved_for_withdrawal')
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
