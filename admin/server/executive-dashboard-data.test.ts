import { describe, expect, it } from 'vitest'
import type { AdminActor } from './action-security'
import type { getBusinessAnalytics } from './analytics-read-service'
import type { getChannelFunnelAnalytics } from './channel-funnel-read-service'
import type { getExecutiveExceptionSummary } from './exceptions-read-service'
import type { getTreasury } from './treasury-read-service'
import {
  addExactDecimals,
  ExecutiveDashboardUnavailableError,
  getExecutiveDashboardData,
  mapSettledEconomics,
  subtractExactDecimals,
  type ExecutiveDashboardEnv,
  type ExecutiveDataDependencies,
} from './executive-dashboard-read-service'

const owner: AdminActor = { subject: 'owner', email: null, roles: ['owner'], authenticatedAt: null }
const finance: AdminActor = { subject: 'finance', email: null, roles: ['finance'], authenticatedAt: null }
const referenceTime = new Date('2026-10-14T15:30:00.000Z')
const env = { DATABASE_URL: 'unused', ACQUISITION_TRACKING_ENABLED: 'true', MAIN_WORKER: {} } as ExecutiveDashboardEnv

function fixtures(): ExecutiveDataDependencies {
  return {
    economics: async (start) => start.startsWith('2026-10-')
      ? [{ currency: 'USD', grossProviderCommission: '100.125', customerCashbackCost: '40.005', cashlyGrossShare: '60.120' },
        { currency: 'EUR', grossProviderCommission: '8', customerCashbackCost: '3', cashlyGrossShare: '5' }]
      : [{ currency: 'USD', grossProviderCommission: '80', customerCashbackCost: '30', cashlyGrossShare: '50' }],
    business: async () => ({
      kpis: { operatingExpenses: { value: '20.12', previous: '10' }, marketingExpenses: { value: '5', previous: '3' }, newUsers: { value: 12, previous: 6 } },
      expenses: { byCategory: [{ code: 'marketing', amountUsd: '5' }, { code: 'payout_fees', amountUsd: '2.12' }, { code: 'infrastructure', amountUsd: '13' }] },
    }) as Awaited<ReturnType<typeof getBusinessAnalytics>>,
    treasury: async () => ({ snapshot: [
      { currency: 'EUR', settledWaitingFunding: '1.10', availableLiability: '2.20', reservedLiability: '3.30' },
      { currency: 'USD', settledWaitingFunding: '10', availableLiability: '5', reservedLiability: '2' },
    ] }) as Awaited<ReturnType<typeof getTreasury>>,
    funnel: async () => ({
      coverage: { acquisitionTrackingEnabled: true, message: 'Collection is active.' },
      channels: { total: 1, items: [{ entryChannel: 'web', source: 'tiktok', medium: 'paid_social', campaign: 'autumn', signupCustomers: 5, shopperCustomers: 3, orderCustomers: 2, paidCustomers: 1 }] },
      activity: [
        { key: 'signup', customerCount: 12 }, { key: 'shopper', availability: 'available', eventCount: 8 },
        { key: 'order_added', customerCount: 4 }, { key: 'verified', customerCount: 3 },
        { key: 'available', customerCount: 2 }, { key: 'withdrawal_paid', customerCount: 1 },
      ],
      funnel: [{ key: 'signup', customerCount: 12 }, { key: 'withdrawal_paid', customerCount: 1, overallRatePercent: '8.33' }],
      notes: ['Recent signup cohorts may show lower downstream conversion.'],
    }) as unknown as Awaited<ReturnType<typeof getChannelFunnelAnalytics>>,
    paidCustomers: async (start) => start.startsWith('2026-10-') ? 2 : 1,
    withdrawals: async () => ({
      requestedCount: 2, requestedUsd: '9.50', processingCount: 1, processingUsd: '3.25',
      paidCount: 4, paidUsd: '40', failedCount: 1, rejectedCount: 0,
      overdueRequestedCount: 1, overdueProcessingCount: 0,
      medianPayoutSeconds: '3600', p90PayoutSeconds: '7200', payoutDurationSampleCount: 4, negativePayoutDurationCount: 0,
    }),
    attention: async (visibility) => ({
      generatedAt: referenceTime.toISOString(),
      summary: { critical: visibility.operations ? 2 : 0, attention: 1, info: 0 },
      signals: visibility.operations
        ? [{ signalKey: 'scheduled_job_repeated_failure', category: 'system_jobs', severity: 'urgent', label: 'Scheduled jobs need attention', count: 2, oldestAgeSeconds: 3600, drillDown: '/operations' }]
        : [{ signalKey: 'withdrawal_requested_overdue', category: 'withdrawals', severity: 'attention', label: 'Requested withdrawals are overdue', count: 1, oldestAgeSeconds: 3600, drillDown: '/withdrawals' }],
    }) as Awaited<ReturnType<typeof getExecutiveExceptionSummary>>,
    customerTrend: async () => [{ bucket: '2026-10-14T00:00:00.000Z', newCustomers: 12, paidCustomers: 2 }],
    economicsTrend: async (_start, _end, _granularity, currency) => [{ bucket: '2026-10-14T00:00:00.000Z', currency, grossProviderCommission: '100.125', customerCashbackCost: '40.005', cashlyGrossShare: '60.120' }],
    withdrawalTrend: async () => [{ bucket: '2026-10-14T00:00:00.000Z', requestedUsd: '9.50', paidUsd: '40' }],
    runtime: async () => ({ generatedAt: referenceTime.toISOString(), featureControls: { source: 'test', unavailable: false, disabledCount: 0, pendingExpiryCount: 0 }, emergencyOverrides: [], provider: null, supportDelivery: null }),
  }
}

describe('executive canonical data composition', () => {
  it('preserves exact currency-isolated settled economics and decimal arithmetic', () => {
    expect(addExactDecimals('0.100', '0.200')).toBe('0.3')
    expect(subtractExactDecimals('60.120', '20.12')).toBe('40')
    const rows = mapSettledEconomics(
      [{ currency: 'EUR', grossProviderCommission: '8', customerCashbackCost: '3', cashlyGrossShare: '5' }, { currency: 'USD', grossProviderCommission: '100.125', customerCashbackCost: '40.005', cashlyGrossShare: '60.120' }],
      [{ currency: 'USD', grossProviderCommission: '80', customerCashbackCost: '30', cashlyGrossShare: '50' }],
    )
    expect(rows.map(row => row.currency)).toEqual(['EUR', 'USD'])
    expect(rows[1].settledGrossShare.comparison.absoluteChange).toBe('10.12')
    expect(rows).not.toHaveProperty('allCurrencyTotal')
  })

  it('returns all eight top KPI datasets without treating parent withdrawals as paid customers', async () => {
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, fixtures())
    const pulse = response.businessPulse?.data as Record<string, any>
    expect(response.businessPulse?.status).toBe('available')
    expect(Object.keys(pulse)).toEqual(expect.arrayContaining(['settledEconomics', 'recordedExpenses', 'currentCashbackLiability', 'pendingWithdrawals', 'newCustomers', 'customersPaidThisPeriod', 'needsAttention']))
    expect(pulse.customersPaidThisPeriod.data.current).toBe('2')
    expect(pulse.pendingWithdrawals.data.combinedAmount).toBe('12.75')
    expect(pulse.currentCashbackLiability.data.byCurrency).toEqual(expect.arrayContaining([
      expect.objectContaining({ currency: 'EUR', totalOutstanding: '6.6' }),
      expect.objectContaining({ currency: 'USD', totalOutstanding: '17' }),
    ]))
    expect(pulse.settledEconomics.data).toHaveLength(2)
    expect(response.expenses?.data).toMatchObject({ operatingExpenses: { amount: '13' }, payoutFees: '2.12', contribution: { current: '40' } })
    expect(response.growth?.data).toMatchObject({ eventActivity: { orderAddedCustomers: 4, paidCustomers: 1 }, signupCohort: { signupToPaidRatePercent: '8.33' } })
    expect(response.acquisition?.data).toMatchObject({ collectionEnabled: true, topSource: { value: 'tiktok', customers: 5 }, shoppingOfferGenerated: 8 })
    expect(response.trends?.data).toMatchObject({ settledEconomics: { currency: 'EUR', availableCurrencies: ['EUR', 'USD'] } })
    expect(JSON.stringify(response)).not.toMatch(/"(?:cac|roas|profit|cashBalance|customerId|visitorHash)"/i)
  })

  it('server-filters Owner-only operational status from Finance', async () => {
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, finance, env, referenceTime, fixtures())
    expect(response.operationalStatus).toBeUndefined()
    expect(response.attention?.data).toMatchObject({ summary: { critical: 0, attention: 1 } })
    expect(JSON.stringify(response.attention?.data)).not.toContain('scheduled_job_repeated_failure')
  })

  it('distinguishes an active no-data period from a completed period with unknown historical coverage', async () => {
    const deps = fixtures()
    const originalFunnel = deps.funnel
    deps.funnel = async (input, readerEnv) => {
      const result = await originalFunnel(input, readerEnv)
      return { ...result, channels: { ...result.channels, total: 0, items: [] } }
    }
    const current = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps)
    const historical = await getExecutiveDashboardData({ preset: 'previous_month', currency: null }, owner, env, referenceTime, deps)
    expect(current.acquisition?.data).toMatchObject({ coverageState: 'active_no_qualifying_data_with_historical_gap' })
    expect(historical.acquisition?.data).toMatchObject({ coverageState: 'historical_coverage_unknown' })
  })

  it('keeps independent sections while a canonical reader fails and never substitutes zero', async () => {
    const deps = fixtures()
    deps.funnel = async () => { throw new Error('postgres://secret@internal') }
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps)
    expect(response.businessPulse?.status).toBe('available')
    expect(response.growth?.status).toBe('temporarily_unavailable')
    expect(response.acquisition?.status).toBe('temporarily_unavailable')
    expect(response.liabilities?.status).toBe('available')
    expect(JSON.stringify(response)).not.toContain('secret')
  })

  it('keeps recorded expenses available when settlement economics fails, but marks contribution unavailable', async () => {
    const deps = fixtures()
    deps.economics = async () => { throw new Error('settlement unavailable') }
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps)
    expect(response.expenses?.status).toBe('available')
    expect(response.expenses?.data).toMatchObject({ recordedExpenses: { current: '20.12' }, contribution: { status: 'temporarily_unavailable' } })
    expect(response.businessPulse?.data).toMatchObject({ settledEconomics: { status: 'temporarily_unavailable' } })
  })

  it('keeps Treasury and Phase 23 sections when Business Analytics fails', async () => {
    const deps = fixtures()
    deps.business = async () => { throw new Error('private business reader failure') }
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps)
    expect(response.businessPulse?.data).toMatchObject({ recordedExpenses: { status: 'temporarily_unavailable' }, newCustomers: { status: 'temporarily_unavailable' }, currentCashbackLiability: { status: 'available' } })
    expect(response.expenses?.status).toBe('temporarily_unavailable')
    expect(response.growth?.status).toBe('available')
    expect(JSON.stringify(response)).not.toContain('private business reader failure')
  })

  it('keeps expenses and withdrawals when Treasury fails without inventing liability zero', async () => {
    const deps = fixtures()
    deps.treasury = async () => { throw new Error('private treasury reader failure') }
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps)
    expect(response.liabilities?.status).toBe('temporarily_unavailable')
    expect(response.businessPulse?.data).toMatchObject({ currentCashbackLiability: { status: 'temporarily_unavailable' }, recordedExpenses: { status: 'available' } })
    expect(response.withdrawals?.status).toBe('available')
    expect(JSON.stringify(response)).not.toContain('private treasury reader failure')
  })

  it('makes attention and operational status unavailable when exception evidence fails', async () => {
    const deps = fixtures()
    deps.attention = async () => { throw new Error('private exception reader failure') }
    const response = await getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps)
    expect(response.attention?.status).toBe('temporarily_unavailable')
    expect(response.operationalStatus?.status).toBe('temporarily_unavailable')
    expect(response.businessPulse?.data).toMatchObject({ needsAttention: { status: 'temporarily_unavailable' }, recordedExpenses: { status: 'available' } })
    expect(JSON.stringify(response)).not.toContain('private exception reader failure')
  })

  it('fails at endpoint level when only static coverage survives', async () => {
    const deps = fixtures()
    const unavailable = async (): Promise<never> => { throw new Error('reader offline') }
    for (const key of Object.keys(deps) as Array<keyof ExecutiveDataDependencies>) {
      Object.assign(deps, { [key]: unavailable })
    }
    await expect(getExecutiveDashboardData({ preset: 'this_month', currency: null }, owner, env, referenceTime, deps))
      .rejects.toBeInstanceOf(ExecutiveDashboardUnavailableError)
  })
})
