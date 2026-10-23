import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { adminGet } from './api'
import { formatAdminAmount, formatAdminDate } from './presentation'
import { TelegramUserMetrics } from './TelegramUserMetrics'

type Status = 'available' | 'unavailable' | 'unauthorized' | 'temporarily_unavailable' | 'not_implemented_yet'
type Section<T> = { status: Status; readAt: string; data?: T }
type Comparison = { absoluteChange: string | null; percentageChange: string | null; percentageAvailable: boolean }
type PeriodMetric = { current: string; previous: string; comparison: Comparison }
type CurrencyEconomics = { currency: string; settledCommission: PeriodMetric; settledCashbackCost: PeriodMetric; settledGrossShare: PeriodMetric }
type Liability = { currency: string; confirmedUnfunded: string; available: string; reserved: string; totalOutstanding: string }
type Metric<T> = { status: Status; data?: T }
type TrendMetric<T> = { status: Status } & Partial<T>
type Pulse = {
  settledEconomics: Metric<CurrencyEconomics[]>
  recordedExpenses: Metric<PeriodMetric>
  currentCashbackLiability: Metric<{ byCurrency: Liability[] }>
  pendingWithdrawals: Metric<{ combinedCount: number; combinedAmount: string; requestedCount: number; processingCount: number }>
  newCustomers: Metric<PeriodMetric>
  customersPaidThisPeriod: Metric<PeriodMetric>
  needsAttention: Metric<{ critical: number; attention: number }>
  descriptions: { settledCommission: string; settledGrossShare: string }
}
type Growth = {
  eventActivity: { newCustomers: number | null; orderAddedCustomers: number | null; verifiedCustomers: number | null; availableCashbackCustomers: number | null; paidCustomers: number | null }
  signupCohort: { signupCustomers: number | null; paidCustomers: number | null; signupToPaidRatePercent: string | null; maturityWarning: string }
}
type Acquisition = {
  collectionEnabled: boolean; coverageState: string; coverageMessage: string; aggregationComplete: boolean; attributedNewCustomers: number | null
  topSource: { value: string; customers: number } | null; topCampaign: { value: string; customers: number } | null
  webAcquisitionCustomers: number | null; telegramAcquisitionCustomers: number | null; shoppingOfferGenerated: number | null; noData: boolean
}
type Withdrawals = {
  requestedCount: number; requestedUsd: string; processingCount: number; processingUsd: string; paidCount: number; paidUsd: string
  failedCount: number; rejectedCount: number; overdueRequestedCount: number; overdueProcessingCount: number
  medianPayoutSeconds: string | null; p90PayoutSeconds: string | null; payoutDurationSampleCount: number
}
type Expenses = {
  recordedExpenses: PeriodMetric; marketingSpend: PeriodMetric; operatingExpenses: { amount: string }; payoutFees: string
  byCategory: Array<{ code: string; name: string; amountUsd: string }>
  contribution: { status: Status; current?: string; comparison?: Comparison; description?: string }
}
type Attention = { summary: { critical: number; attention: number; info: number }; signals: Array<{ signalKey: string; severity: 'urgent' | 'attention' | 'info'; label: string; count: number; oldestAgeSeconds: number | null; drillDown: string }> }
type Operational = { value: 'CRITICAL' | 'ATTENTION' | 'CLEAR' | 'UNAVAILABLE'; causes: Array<{ label: string; count: number; drillDown: string }> }
type TrendPoint = { bucket: string; [key: string]: string | number }
type Trend = {
  granularity: 'day' | 'week'
  customerProgression: TrendMetric<{ points: Array<{ bucket: string; newCustomers: number; paidCustomers: number }> }>
  settledEconomics: TrendMetric<{ currency: string; availableCurrencies: string[]; points: Array<{ bucket: string; grossProviderCommission: string; customerCashbackCost: string; cashlyGrossShare: string }> }>
  withdrawalFlow: TrendMetric<{ points: Array<{ bucket: string; requestedUsd: string; paidUsd: string }> }>
}
export type ExecutiveDashboardData = {
  generatedAt: string
  period: { preset: string; kind: string; start: string; end: string }
  businessPulse?: Section<Pulse>; growth?: Section<Growth>; acquisition?: Section<Acquisition>; liabilities?: Section<{ byCurrency: Liability[] }>
  withdrawals?: Section<Withdrawals>; expenses?: Section<Expenses>; attention?: Section<Attention>; operationalStatus?: Section<Operational>; trends?: Section<Trend>
}

export const EXECUTIVE_PRESET_OPTIONS = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['last_7_days', 'Last 7 days'], ['last_30_days', 'Last 30 days'],
  ['this_month', 'This month'], ['previous_month', 'Previous month'], ['this_year', 'This year'],
] as const

const isAvailable = <T,>(section: Section<T> | Metric<T> | undefined): section is (Section<T> | Metric<T>) & { data: T } => section?.status === 'available' && section.data !== undefined
const money = (value: string, currency: string) => `${formatAdminAmount(value, currency)}${currency === 'USD' ? ' USD' : ''}`
const count = (value: number | null) => value === null ? 'Unavailable' : String(value)
const percent = (value: string | null) => value === null ? 'N/A' : `${value}%`
const duration = (value: string | null) => value === null ? 'N/A' : `${value} seconds`
const statusText = (status: Status | undefined) => status === 'temporarily_unavailable' ? 'Temporarily unavailable' : status === 'unauthorized' ? 'Restricted' : 'Unavailable'

export function ComparisonText({ comparison, currency }: { comparison: Comparison; currency?: string }) {
  if (comparison.absoluteChange === null) return <small>Comparison unavailable</small>
  const absolute = currency ? money(comparison.absoluteChange, currency) : comparison.absoluteChange
  return <small>vs previous: {absolute}{comparison.percentageAvailable && comparison.percentageChange !== null ? ` (${comparison.percentageChange}%)` : ''}</small>
}

function Kpi({ title, basis, to, description, children }: { title: string; basis: 'Selected period' | 'Current snapshot'; to: string; description?: string; children: ReactNode }) {
  return <article className="executive-kpi"><div className="executive-kpi-heading"><h3>{title}</h3><span>{basis}</span></div><div className="executive-kpi-value">{children}</div>{description && <p className="executive-kpi-description">{description}</p>}<Link to={to} className="executive-link" aria-label={`View ${title} details`}>View details →</Link></article>
}

function MoneyRows({ rows, field, description }: { rows: CurrencyEconomics[]; field: 'settledCommission' | 'settledGrossShare'; description?: string }) {
  if (!rows.length) return <p className="executive-muted">No settled items in this period.</p>
  return <>{rows.map(row => <div className="executive-currency-row" key={row.currency}><strong>{row.currency}</strong><div><b>{money(row[field].current, row.currency)}</b><ComparisonText comparison={row[field].comparison} currency={row.currency}/></div></div>)}{description && <p className="executive-kpi-description">{description}</p>}</>
}

function StatePanel<T>({ section, children }: { section: Section<T> | undefined; children: (data: T) => ReactNode }) {
  if (!section || section.status === 'unauthorized') return null
  return isAvailable(section) ? <>{children(section.data)}</> : <p className="executive-unavailable" role="status">{statusText(section.status)}</p>
}

function Panel({ title, basis, to, children, className = '' }: { title: string; basis: 'Selected period' | 'Current snapshot'; to?: string; children: ReactNode; className?: string }) {
  return <section className={`executive-panel ${className}`}><header><div><span className="executive-basis">{basis}</span><h2>{title}</h2></div>{to && <Link to={to} className="executive-link">View details →</Link>}</header>{children}</section>
}

function DataRow({ label, value }: { label: string; value: ReactNode }) {
  return <div className="executive-data-row"><span>{label}</span><strong>{value}</strong></div>
}

// Numeric conversion is used solely to scale a visual bar. Display values remain the API's exact strings.
function TrendChart({ title, points, series, currency }: { title: string; points: TrendPoint[]; series: Array<{ key: string; label: string }>; currency?: string }) {
  if (!points.length) return <p className="executive-muted">No activity in this period.</p>
  const values = points.flatMap(point => series.map(item => Math.max(0, Number(point[item.key]) || 0)))
  const maximum = Math.max(1, ...values)
  const visualHeight = (value: string | number) => { const positive = Math.max(0, Number(value) || 0); return positive === 0 ? '0%' : `${Math.max(2, positive / maximum * 100)}%` }
  return <div className="executive-chart">
    <table className="executive-sr-only"><caption>{title} by period{currency ? `, ${currency}` : ''}</caption><thead><tr><th scope="col">Period</th>{series.map(item => <th scope="col" key={item.key}>{item.label}</th>)}</tr></thead><tbody>{points.map(point => <tr key={point.bucket}><th scope="row">{point.bucket}</th>{series.map(item => <td key={item.key}>{currency ? money(String(point[item.key]), currency) : point[item.key]}</td>)}</tr>)}</tbody></table>
    <div aria-hidden="true">
    <div className="executive-chart-legend">{series.map((item, index) => <span key={item.key}><i className={`executive-series-${index}`} aria-hidden="true"/>{item.label}</span>)}</div>
    <div className="executive-chart-scroll"><div className="executive-chart-buckets">{points.map(point => <div className="executive-chart-bucket" key={point.bucket} title={series.map(item => `${item.label}: ${currency ? money(String(point[item.key]), currency) : point[item.key]}`).join(' · ')}><div className="executive-chart-bars">{series.map((item, index) => <span key={item.key} className={`executive-series-${index}`} style={{ height: visualHeight(point[item.key]) }}/>)}</div><small>{point.bucket.slice(5, 10)}</small></div>)}</div></div>
    </div><p className="executive-chart-summary">{points.length} {points.length === 1 ? 'bucket' : 'buckets'} · {currency ? `${currency} only` : 'customer counts'}</p>
  </div>
}

export function ExecutiveDashboardView({ data, currency, onCurrencyChange }: { data: ExecutiveDashboardData; currency: string | null; onCurrencyChange: (value: string) => void }) {
  const pulse = isAvailable(data.businessPulse) ? data.businessPulse.data : null
  const economics = pulse?.settledEconomics
  const economicRows = isAvailable(economics) ? economics.data : null
  const trends = isAvailable(data.trends) ? data.trends.data : null
  const economicTrend = trends?.settledEconomics
  const availableCurrencies = economicTrend?.availableCurrencies ?? []
  return <div className="executive-body">
    <section aria-labelledby="executive-pulse-title"><div className="executive-section-intro"><h2 id="executive-pulse-title">Business pulse</h2><p>Period flows and current obligations are labelled separately.</p></div><div className="executive-kpi-grid">
      <Kpi title="Settled commission" basis="Selected period" to="/analytics" description={pulse?.descriptions.settledCommission}>{economicRows ? <MoneyRows rows={economicRows} field="settledCommission"/> : statusText(economics?.status)}</Kpi>
      <Kpi title="Settled gross share" basis="Selected period" to="/analytics" description="Commission less customer cashback on the same settled items; not realized profit.">{economicRows ? <MoneyRows rows={economicRows} field="settledGrossShare"/> : statusText(economics?.status)}</Kpi>
      <Kpi title="Recorded expenses" basis="Selected period" to="/analytics?tab=expenses">{isAvailable(pulse?.recordedExpenses) ? <><b>{money(pulse.recordedExpenses.data.current, 'USD')}</b><ComparisonText comparison={pulse.recordedExpenses.data.comparison} currency="USD"/></> : statusText(pulse?.recordedExpenses.status)}</Kpi>
      <Kpi title="Current cashback liability" basis="Current snapshot" to="/treasury">{isAvailable(pulse?.currentCashbackLiability) ? (pulse.currentCashbackLiability.data.byCurrency.length ? pulse.currentCashbackLiability.data.byCurrency.map(row => <DataRow key={row.currency} label={row.currency} value={money(row.totalOutstanding, row.currency)}/>) : 'No outstanding liability') : statusText(pulse?.currentCashbackLiability.status)}</Kpi>
      <Kpi title="Pending withdrawals" basis="Current snapshot" to="/withdrawals">{isAvailable(pulse?.pendingWithdrawals) ? <><b>{pulse.pendingWithdrawals.data.combinedCount} parent requests</b><DataRow label="Total" value={money(pulse.pendingWithdrawals.data.combinedAmount, 'USD')}/><small>Requested {pulse.pendingWithdrawals.data.requestedCount} · Processing {pulse.pendingWithdrawals.data.processingCount}</small></> : statusText(pulse?.pendingWithdrawals.status)}</Kpi>
      <Kpi title="New customers" basis="Selected period" to="/analytics?tab=growth">{isAvailable(pulse?.newCustomers) ? <><b>{pulse.newCustomers.data.current}</b><ComparisonText comparison={pulse.newCustomers.data.comparison}/></> : statusText(pulse?.newCustomers.status)}</Kpi>
      <Kpi title="Customers paid this period" basis="Selected period" to="/analytics?tab=acquisition-funnel">{isAvailable(pulse?.customersPaidThisPeriod) ? <><b>{pulse.customersPaidThisPeriod.data.current}</b><ComparisonText comparison={pulse.customersPaidThisPeriod.data.comparison}/></> : statusText(pulse?.customersPaidThisPeriod.status)}</Kpi>
      <Kpi title="Needs attention" basis="Current snapshot" to="/exceptions">{isAvailable(pulse?.needsAttention) ? <>{pulse.needsAttention.data.critical || pulse.needsAttention.data.attention ? <><DataRow label="Critical" value={pulse.needsAttention.data.critical}/><DataRow label="Attention" value={pulse.needsAttention.data.attention}/></> : <span>No urgent issues</span>}</> : statusText(pulse?.needsAttention.status)}</Kpi>
    </div></section>
    <div className="executive-panel-grid">
      <Panel title="Customer progress" basis="Selected period" to="/analytics?tab=acquisition-funnel"><StatePanel section={data.growth}>{growth => <><p className="executive-muted">Event activity — each stage uses its own event date.</p><DataRow label="New customers" value={count(growth.eventActivity.newCustomers)}/><DataRow label="Added an order" value={count(growth.eventActivity.orderAddedCustomers)}/><DataRow label="Verified" value={count(growth.eventActivity.verifiedCustomers)}/><DataRow label="Cashback available" value={count(growth.eventActivity.availableCashbackCustomers)}/><DataRow label="Paid customers" value={count(growth.eventActivity.paidCustomers)}/><div className="executive-inset"><strong>Signup cohort → paid conversion</strong><p>{percent(growth.signupCohort.signupToPaidRatePercent)} · {count(growth.signupCohort.paidCustomers)} of {count(growth.signupCohort.signupCustomers)} signup customers</p><small>{growth.signupCohort.maturityWarning || 'Recent signup cohorts may have had less time to progress.'}</small></div></>}</StatePanel></Panel>
      <Panel title="Acquisition" basis="Selected period" to="/analytics?tab=acquisition-funnel"><StatePanel section={data.acquisition}>{acquisition => <><p className="executive-muted">{acquisition.collectionEnabled ? 'Acquisition collection is active. Historical activity before enablement remains unattributed.' : acquisition.coverageMessage}</p>{!acquisition.collectionEnabled || acquisition.coverageState === 'historical_coverage_unknown' ? <p className="executive-empty">Historical coverage unavailable.</p> : acquisition.noData ? <p className="executive-empty">Collection is active; reporting will populate as new activity arrives.</p> : <><DataRow label="Attributed new customers" value={count(acquisition.attributedNewCustomers)}/><DataRow label="Top source" value={acquisition.topSource ? `${acquisition.topSource.value} · ${acquisition.topSource.customers}` : 'Unavailable'}/><DataRow label="Top campaign" value={acquisition.topCampaign ? `${acquisition.topCampaign.value} · ${acquisition.topCampaign.customers}` : 'Unavailable'}/><DataRow label="Acquired through Web" value={count(acquisition.webAcquisitionCustomers)}/><DataRow label="Acquired through Telegram" value={count(acquisition.telegramAcquisitionCustomers)}/><DataRow label="Shopping offers generated" value={count(acquisition.shoppingOfferGenerated)}/></>}</>}</StatePanel></Panel>
      <Panel title="Cashback liability" basis="Current snapshot" to="/treasury" className="executive-compact-panel"><StatePanel section={data.liabilities}>{liabilities => liabilities.byCurrency.length ? <div className="executive-liability-list">{liabilities.byCurrency.map(row => <div className="executive-inset" key={row.currency}><strong>{row.currency}</strong><DataRow label="Confirmed, unfunded" value={money(row.confirmedUnfunded, row.currency)}/><DataRow label="Available" value={money(row.available, row.currency)}/><DataRow label="Reserved" value={money(row.reserved, row.currency)}/><DataRow label="Total outstanding" value={money(row.totalOutstanding, row.currency)}/></div>)}</div> : <p className="executive-empty">No outstanding cashback liability.</p>}</StatePanel></Panel>
      <Panel title="Withdrawal health" basis="Current snapshot" to="/withdrawals"><StatePanel section={data.withdrawals}>{withdrawals => <><DataRow label="Requested" value={`${withdrawals.requestedCount} · ${money(withdrawals.requestedUsd, 'USD')}`}/><DataRow label="Processing" value={`${withdrawals.processingCount} · ${money(withdrawals.processingUsd, 'USD')}`}/><p className="executive-muted">Selected period</p><DataRow label="Paid" value={`${withdrawals.paidCount} · ${money(withdrawals.paidUsd, 'USD')}`}/><DataRow label="Overdue requested / processing" value={`${withdrawals.overdueRequestedCount} / ${withdrawals.overdueProcessingCount}`}/><DataRow label="Failed / rejected" value={`${withdrawals.failedCount} / ${withdrawals.rejectedCount}`}/><DataRow label="Median payout time" value={duration(withdrawals.medianPayoutSeconds)}/><DataRow label="p90 payout time" value={duration(withdrawals.p90PayoutSeconds)}/><small>Duration sample: {withdrawals.payoutDurationSampleCount}</small></>}</StatePanel></Panel>
      <Panel title="Expenses" basis="Selected period" to="/analytics?tab=expenses"><StatePanel section={data.expenses}>{expenses => <><DataRow label="Recorded expenses" value={money(expenses.recordedExpenses.current, 'USD')}/><DataRow label="Marketing spend" value={money(expenses.marketingSpend.current, 'USD')}/><DataRow label="Operating expenses" value={money(expenses.operatingExpenses.amount, 'USD')}/><DataRow label="Payout fees" value={money(expenses.payoutFees, 'USD')}/>{expenses.byCategory.length > 0 && <div className="executive-inset"><strong>By category</strong>{expenses.byCategory.map(row => <DataRow key={row.code} label={row.name} value={money(row.amountUsd, 'USD')}/>)}</div>}<div className="executive-inset"><strong>USD settled gross share less recorded expenses</strong><p>{expenses.contribution.status === 'available' && expenses.contribution.current !== undefined ? money(expenses.contribution.current, 'USD') : statusText(expenses.contribution.status)}</p><small>Settlement-based business share less recorded period expenses; not realized profit.</small></div></>}</StatePanel></Panel>
      <Panel title="Needs attention" basis="Current snapshot" to="/exceptions" className="executive-compact-panel"><StatePanel section={data.attention}>{attention => attention.signals.length ? <div className="executive-attention-list">{[...attention.signals].sort((a, b) => ({ urgent: 0, attention: 1, info: 2 })[a.severity] - ({ urgent: 0, attention: 1, info: 2 })[b.severity]).map(signal => <div className="executive-attention-row" key={signal.signalKey}><span className={`executive-severity ${signal.severity}`}>{signal.severity === 'urgent' ? 'Critical' : signal.severity === 'attention' ? 'Attention' : 'Info'}</span><span>{signal.label} · {signal.count}{signal.oldestAgeSeconds !== null ? ` · oldest ${duration(String(signal.oldestAgeSeconds))}` : ''}</span><Link to={signal.drillDown} className="executive-link">Review →</Link></div>)}</div> : <p className="executive-empty">No current issues needing attention.</p>}</StatePanel></Panel>
      {data.operationalStatus && data.operationalStatus.status !== 'unauthorized' && <Panel title="Operational status" basis="Current snapshot" to="/exceptions"><StatePanel section={data.operationalStatus}>{status => <><strong className={`executive-status ${status.value.toLowerCase()}`}>{status.value === 'CLEAR' ? '✓ Clear' : status.value === 'UNAVAILABLE' ? '○ Unavailable' : status.value === 'CRITICAL' ? '! Critical' : '! Attention'}</strong>{status.causes.length ? status.causes.map((cause, index) => <DataRow key={`${cause.label}-${index}`} label={cause.label} value={cause.count}/>) : <p className="executive-muted">{status.value === 'CLEAR' ? 'No current operational exceptions in the authorized scope.' : 'No trustworthy operational status available.'}</p>}</>}</StatePanel></Panel>}
    </div>
    <section aria-labelledby="executive-trends-title"><div className="executive-section-intro"><h2 id="executive-trends-title">Trends</h2><p>Stored activity only; no projected values.</p></div><div className="executive-chart-grid"><Panel title="Customer progression" basis="Selected period" to="/analytics?tab=growth"><StatePanel section={data.trends}>{trend => trend.customerProgression.status === 'available' && trend.customerProgression.points ? <TrendChart title="Customer progression" points={trend.customerProgression.points} series={[{ key: 'newCustomers', label: 'New customers' }, { key: 'paidCustomers', label: 'Customers paid' }]}/> : <p className="executive-unavailable">{statusText(trend.customerProgression.status)}</p>}</StatePanel></Panel>
      <Panel title="Settled economics" basis="Selected period" to="/analytics"><StatePanel section={data.trends}>{trend => <>{availableCurrencies.length > 1 && <label className="executive-chart-control">Chart currency<select aria-label="Settled economics chart currency" value={currency && availableCurrencies.includes(currency) ? currency : trend.settledEconomics.currency ?? availableCurrencies[0]} onChange={event => onCurrencyChange(event.target.value)}>{availableCurrencies.map(item => <option value={item} key={item}>{item}</option>)}</select></label>}{trend.settledEconomics.status === 'available' && trend.settledEconomics.points && trend.settledEconomics.currency ? <TrendChart title="Settled economics" points={trend.settledEconomics.points} currency={trend.settledEconomics.currency} series={[{ key: 'grossProviderCommission', label: 'Settled commission' }, { key: 'customerCashbackCost', label: 'Cashback cost' }, { key: 'cashlyGrossShare', label: 'Settled gross share' }]}/> : <p className="executive-unavailable">{trend.settledEconomics.status === 'unavailable' ? 'No settled economics in this period.' : statusText(trend.settledEconomics.status)}</p>}</>}</StatePanel></Panel>
      <Panel title="Withdrawal flow" basis="Selected period" to="/withdrawals"><StatePanel section={data.trends}>{trend => trend.withdrawalFlow.status === 'available' && trend.withdrawalFlow.points ? <TrendChart title="Withdrawal flow" points={trend.withdrawalFlow.points} currency="USD" series={[{ key: 'requestedUsd', label: 'Requested USD' }, { key: 'paidUsd', label: 'Paid USD' }]}/> : <p className="executive-unavailable">{statusText(trend.withdrawalFlow.status)}</p>}</StatePanel></Panel></div></section>
  </div>
}

export function ExecutiveDashboardPage() {
  const [params, setParams] = useSearchParams()
  const requestedPreset = params.get('preset') ?? 'last_30_days'
  const preset = EXECUTIVE_PRESET_OPTIONS.some(([value]) => value === requestedPreset) ? requestedPreset : 'last_30_days'
  const currency = params.get('currency')
  const [refresh, setRefresh] = useState(0)
  const requestKey = `${preset}:${currency ?? ''}:${refresh}`
  const [state, setState] = useState<{ key: string; loading: boolean; data?: ExecutiveDashboardData; error?: string }>({ key: requestKey, loading: true })
  useEffect(() => {
    let active = true
    setState({ key: requestKey, loading: true })
    const query = new URLSearchParams({ preset })
    if (currency) query.set('currency', currency)
    adminGet<ExecutiveDashboardData>(`/api/admin/dashboard/executive?${query}`).then(data => { if (active) setState({ key: requestKey, loading: false, data }) }).catch(() => { if (active) setState({ key: requestKey, loading: false, error: 'Executive data is temporarily unavailable.' }) })
    return () => { active = false }
  }, [preset, currency, refresh, requestKey])
  const updateQuery = (key: string, value: string) => { const next = new URLSearchParams(params); next.set(key, value); if (key === 'preset') next.delete('currency'); setParams(next) }
  const loading = state.loading || state.key !== requestKey
  return <div className="executive-dashboard"><header className="executive-header"><div><h1>Dashboard</h1><p>Business performance, customer progress, liabilities and operational issues.</p></div><div className="executive-controls"><label>Period<select aria-label="Dashboard period" value={preset} onChange={event => updateQuery('preset', event.target.value)}>{EXECUTIVE_PRESET_OPTIONS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><button type="button" onClick={() => setRefresh(value => value + 1)} disabled={loading}>Retry / refresh</button></div></header><TelegramUserMetrics/>
    {loading ? <div className="executive-loading" role="status" aria-live="polite">Loading executive dashboard…</div> : state.error ? <div className="executive-unavailable" role="alert">{state.error} <button type="button" onClick={() => setRefresh(value => value + 1)}>Retry</button></div> : state.data && <><p className="executive-asof">As of {formatAdminDate(state.data.generatedAt)} · UTC period {state.data.period.start.slice(0, 10)} to {state.data.period.end.slice(0, 10)} (end exclusive)</p><ExecutiveDashboardView data={state.data} currency={currency} onCurrencyChange={value => updateQuery('currency', value)}/></>}
  </div>
}
