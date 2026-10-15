import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AnalyticsPage, analyticsTabFromQuery } from './AnalyticsPage'
import { ComparisonText, ExecutiveDashboardView, EXECUTIVE_PRESET_OPTIONS, type ExecutiveDashboardData } from './ExecutiveDashboardPage'

const readAt = '2026-10-14T12:00:00.000Z'
const available = <T,>(data: T) => ({ status: 'available' as const, readAt, data })
const comparison = { absoluteChange: '1', percentageChange: '10', percentageAvailable: true }
const metric = (current: string) => ({ current, previous: '10', comparison })
const fixture: ExecutiveDashboardData = {
  generatedAt: readAt, period: { preset: 'last_30_days', kind: 'ROLLING', start: '2026-09-14T12:00:00.000Z', end: readAt },
  businessPulse: available({ settledEconomics: { status: 'available', data: [
    { currency: 'EUR', settledCommission: metric('11'), settledCashbackCost: metric('2'), settledGrossShare: metric('9') },
    { currency: 'USD', settledCommission: metric('20'), settledCashbackCost: metric('5'), settledGrossShare: metric('15') },
  ] }, recordedExpenses: { status: 'available', data: metric('7') },
  currentCashbackLiability: { status: 'available', data: { byCurrency: [{ currency: 'EUR', confirmedUnfunded: '1', available: '2', reserved: '3', totalOutstanding: '6' }] } },
  pendingWithdrawals: { status: 'available', data: { combinedCount: 2, combinedAmount: '12', requestedCount: 1, processingCount: 1 } },
  newCustomers: { status: 'available', data: metric('4') }, customersPaidThisPeriod: { status: 'available', data: metric('1') },
  needsAttention: { status: 'available', data: { critical: 0, attention: 0 } },
  descriptions: { settledCommission: 'Commission recorded when cashback settled. This is not confirmed cash received.', settledGrossShare: 'Stored gross share.' } }),
  growth: available({ eventActivity: { newCustomers: 4, orderAddedCustomers: 2, verifiedCustomers: 1, availableCashbackCustomers: 1, paidCustomers: 1 }, signupCohort: { signupCustomers: 4, paidCustomers: 1, signupToPaidRatePercent: '25', maturityWarning: 'Recent cohorts may have had less time to progress.' } }),
  acquisition: available({ collectionEnabled: true, coverageState: 'active_with_historical_unknown', coverageMessage: 'Collection active', aggregationComplete: true, attributedNewCustomers: 2, topSource: { value: 'tiktok', customers: 2 }, topCampaign: { value: 'autumn', customers: 1 }, webAcquisitionCustomers: 2, telegramAcquisitionCustomers: 0, shoppingOfferGenerated: 3, noData: false }),
  liabilities: available({ byCurrency: [{ currency: 'EUR', confirmedUnfunded: '1', available: '2', reserved: '3', totalOutstanding: '6' }] }),
  withdrawals: available({ requestedCount: 1, requestedUsd: '10', processingCount: 1, processingUsd: '2', paidCount: 1, paidUsd: '8', failedCount: 0, rejectedCount: 0, overdueRequestedCount: 0, overdueProcessingCount: 0, medianPayoutSeconds: '120', p90PayoutSeconds: '180', payoutDurationSampleCount: 1 }),
  expenses: available({ recordedExpenses: metric('7'), marketingSpend: metric('2'), operatingExpenses: { amount: '4' }, payoutFees: '1', byCategory: [], contribution: { status: 'available', current: '8', description: 'Not realized profit.' } }),
  attention: available({ summary: { critical: 0, attention: 0, info: 0 }, signals: [] }),
  operationalStatus: available({ value: 'CLEAR', causes: [] }),
  trends: available({ granularity: 'day', customerProgression: { status: 'available', points: [{ bucket: '2026-10-13', newCustomers: 3, paidCustomers: 1 }] }, settledEconomics: { status: 'available', currency: 'EUR', availableCurrencies: ['EUR', 'USD'], points: [{ bucket: '2026-10-13', grossProviderCommission: '11', customerCashbackCost: '2', cashlyGrossShare: '9' }] }, withdrawalFlow: { status: 'available', points: [{ bucket: '2026-10-13', requestedUsd: '10', paidUsd: '8' }] } }),
}

const render = (data: ExecutiveDashboardData = fixture) => renderToStaticMarkup(<MemoryRouter><ExecutiveDashboardView data={data} currency={null} onCurrencyChange={() => {}}/></MemoryRouter>)

describe('Phase 24 executive dashboard UI', () => {
  it('renders the eight approved cards, exact currency labels, and snapshot/period context', () => {
    const html = render()
    for (const label of ['Settled commission', 'Settled gross share', 'Recorded expenses', 'Current cashback liability', 'Pending withdrawals', 'New customers', 'Customers paid this period', 'Needs attention']) expect(html).toContain(label)
    expect((html.match(/class="executive-kpi"/g) ?? [])).toHaveLength(8)
    expect(html).toContain('11 EUR'); expect(html).toContain('$20.00 USD'); expect(html).toContain('Current snapshot'); expect(html).toContain('Selected period')
    expect(html).not.toContain('Cash balance'); expect(html).not.toContain('Campaign profit')
  })
  it('keeps owner-only operational content absent when the server omits it', () => {
    const html = render({ ...fixture, operationalStatus: undefined })
    expect(html).not.toContain('Operational status')
    expect(html).toContain('Settled commission')
  })
  it('distinguishes a failed reader, real zero, and collection with no data', () => {
    const html = render({ ...fixture, growth: { status: 'temporarily_unavailable', readAt }, acquisition: available({ ...fixture.acquisition!.data!, noData: true, topSource: null, topCampaign: null, attributedNewCustomers: null }) })
    expect(html).toContain('Temporarily unavailable')
    expect(html).toContain('Collection is active; reporting will populate as new activity arrives.')
    expect(html).not.toContain('Acquired through Telegram')
    expect(render()).toContain('Acquired through Telegram</span><strong>0</strong>')
    expect(html).toContain('No urgent issues')
  })
  it('uses backend comparisons without inventing zero-denominator percentages', () => {
    const html = renderToStaticMarkup(<ComparisonText comparison={{ absoluteChange: '10', percentageChange: null, percentageAvailable: false }}/>)
    expect(html).toContain('10'); expect(html).not.toContain('100%'); expect(html).not.toContain('Infinity')
  })
  it('supports every preset and stable Analytics tab deep links', () => {
    expect(EXECUTIVE_PRESET_OPTIONS).toHaveLength(7)
    expect(analyticsTabFromQuery('growth')).toBe('Growth')
    expect(analyticsTabFromQuery('expenses')).toBe('Expenses')
    expect(analyticsTabFromQuery('acquisition-funnel')).toBe('Acquisition & Funnel')
    expect(analyticsTabFromQuery('bad-value')).toBe('Overview')
    const source = readFileSync('admin/app/AnalyticsPage.tsx', 'utf8')
    expect(source).toContain('useSearchParams')
    expect(source).not.toContain('acquisition collection disabled')
    expect(source).not.toContain('collection is currently disabled')
    expect(AnalyticsPage).toBeTypeOf('function')
  })
  it('has responsive layout, visible focus, and all three currency-safe charts', () => {
    const html = render()
    expect(html).toContain('Customer progression')
    expect(html).toContain('Settled economics chart currency')
    expect(html).toContain('Withdrawal flow')
    expect(html).toContain('EUR only')
    const css = readFileSync('admin/app/styles.css', 'utf8')
    expect(css).toContain('.executive-kpi-grid{display:grid;grid-template-columns:repeat(4')
    expect(css).toContain('.executive-link:focus-visible')
    expect(css).toContain('@media(max-width:680px)')
    expect(html).toContain('executive-compact-panel')
    expect(css).toContain('.executive-compact-panel{align-self:start}')
    expect(css).toContain('.executive-chart{position:relative}')
    expect(css).toContain('.executive-sr-only{position:absolute;left:-10000px;top:0;')
  })
})
