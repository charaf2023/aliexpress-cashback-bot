import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { adminGet, adminPost, AdminApiError, type PageResult } from './api'
import { StartWithdrawalProcessing } from './StartWithdrawalProcessing'
import { RejectWithdrawal } from './RejectWithdrawal'
import { WithdrawalMethodsPage } from './WithdrawalMethodsPage'
import { BusinessSettingsPanel } from './BusinessSettingsPanel'
import { OrderResyncAction } from './OrderResyncAction'
import { OrderDeleteAction } from './OrderDeleteAction'
import { FinancialReconciliationActions } from './FinancialReconciliationActions'
import { OperationsPage } from './OperationsPage'
import { SupportConversationPage, SupportInboxPage } from './SupportPage'
import { TeamRolesPage } from './TeamRolesPage'
import { CustomerAccountActions } from './CustomerAccountActions'
import { TelegramUserMetrics } from './TelegramUserMetrics'
import { AnalyticsPage } from './AnalyticsPage'
import { ExecutiveDashboardPage } from './ExecutiveDashboardPage'
import { HomePromotionsPage } from './HomePromotionsPage'
import { HomePromotionPreviewPage } from './HomePromotionPreviewPage'
import { TreasuryPage } from './TreasuryPage'
import { ReconciliationCenterPage as FinancialReconciliationPage, ReconciliationFindingDetailPage as FinancialReconciliationDetailPage } from './ReconciliationCenterPage'
import { ExceptionsPage } from './ExceptionsPage'
import { AdminIcon, type AdminIconName } from './icons'
import {
  Banner,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  MetricCard,
  MetricGrid,
  PageHeader,
  StatusBadge,
  type SemanticTone,
} from './design-system'
import { browserSidebarStorage, readSidebarPreference, writeSidebarPreference } from './sidebar-state'
import {
  WithdrawalAllocationsPanel,
  type WithdrawalAllocationSummaryView,
  type WithdrawalAllocationView,
} from './WithdrawalAllocationsPanel'
import {
  ADMIN_TIME_ZONE_LABEL,
  DASHBOARD_PARENT_CLAIMS_LABEL,
  EMPTY_VALUE,
  MIDDLE_DOT,
  adminStatus,
  formatAdminAmount,
  formatAdminDate,
  formatAdminUsd,
  notificationEventLabel,
  payoutMethodLabel,
  type AdminStatusDomain,
} from './presentation'
import {
  SEARCH_DEBOUNCE_MS,
  buildAdminListPath,
  readListPage,
  updateListQuery,
  type ListQueryKey,
} from './list-query'

export { formatAdminUsd } from './presentation'

interface NavigationItem { path:string; label:string; icon:AdminIconName }
interface NavigationGroup { label:string; items:NavigationItem[] }

export const ADMIN_NAVIGATION_GROUPS:NavigationGroup[] = [
  { label:'Overview', items:[
    { path:'/', label:'Dashboard', icon:'dashboard' },
    { path:'/analytics', label:'Analytics', icon:'analytics' },
    { path:'/treasury', label:'Treasury & Liabilities', icon:'funding' },
  ] },
  { label:'Operations', items:[
    { path: '/operations', label:'Operations', icon:'operations' },
    { path:'/exceptions', label:'Exceptions / Needs Attention', icon:'reconciliation' },
    { path:'/orders', label:'Orders', icon:'orders' },
    { path:'/funding', label:'Funding', icon:'funding' },
    { path:'/withdrawals', label:'Withdrawals', icon:'withdrawals' },
    { path:'/financial-reconciliation', label:'Financial Reconciliation', icon:'reconciliation' },
  ] },
  { label:'People', items:[
    { path:'/users', label:'Users', icon:'users' },
    { path:'/team', label:'Team & Roles', icon:'users' },
    { path:'/support', label:'Support', icon:'notifications' },
    { path:'/notifications', label:'Notifications', icon:'notifications' },
  ] },
  { label:'Marketing', items:[{ path:'/home-promotions', label:'Homepage Promotions', icon:'analytics' }] },
  { label:'Configuration', items:[{ path:'/settings', label:'Settings', icon:'settings' }] },
]
export const ADMIN_NAVIGATION_PATHS=ADMIN_NAVIGATION_GROUPS.flatMap(group=>group.items.map(item=>item.path))

function useApi<T>(path: string, refreshKey = 0) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true })
  useEffect(() => {
    let active = true
    setState({ loading: true })
    adminGet<T>(path).then((data) => active && setState({ data, loading: false })).catch((error: Error) => active && setState({ error, loading: false }))
    return () => { active = false }
  }, [path, refreshKey])
  return state
}

const usd = formatAdminUsd

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timeout = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timeout)
  }, [delay, value])
  return debounced
}

const PageHeading=PageHeader

function AsyncState<T>({ state, children }: { state: ReturnType<typeof useApi<T>>; children: (data: T) => ReactNode }) {
  if (state.loading) return <LoadingState />
  if (state.error) {
    const status = state.error instanceof AdminApiError ? state.error.status : 0
    const title = status === 401 ? 'Authentication required' : status === 403 ? 'Authorization required' : status === 404 ? 'Record not found' : 'Data unavailable'
    return <ErrorState title={title} message={state.error.message} />
  }
  return <>{children(state.data as T)}</>
}

interface DashboardMetrics { customers:number; parentOrders:number; pendingUsd:string; waitingFundingUsd:string; availableUsd:string; reservedUsd:string; activeWithdrawals:number; notificationQueue:number }
function Dashboard() {
  const state = useApi<DashboardMetrics>('/api/admin/dashboard')
  return <><PageHeading title="Dashboard" description="Current customer cashback operations." /><TelegramUserMetrics/><AsyncState state={state}>{(data) => <>
    <MetricGrid className="seven">
      <MetricCard label="Total Customers" value={String(data.customers)} detail="Live read-only metric" tone="blue" icon="users" />
      <MetricCard label={DASHBOARD_PARENT_CLAIMS_LABEL} value={String(data.parentOrders)} detail="Live read-only metric" tone="blue" icon="orders" />
      <MetricCard label="Pending Cashback (USD)" value={usd(data.pendingUsd)} detail="Provisional customer amount" tone="amber" />
      <MetricCard label="Waiting Funding (USD)" value={usd(data.waitingFundingUsd)} detail="Settled, awaiting funding" tone="purple" icon="funding" />
      <MetricCard label="Available Cashback (USD)" value={usd(data.availableUsd)} detail="Customer-withdrawable amount" tone="pink" />
      <MetricCard label="Reserved for Withdrawal (USD)" value={usd(data.reservedUsd)} detail="Committed for payout" tone="pink" icon="withdrawals" />
      <MetricCard label="Active Withdrawals" value={String(data.activeWithdrawals)} detail="Requires operational attention" tone={data.activeWithdrawals?'amber':'green'} icon="withdrawals" />
      <MetricCard label="Notification Queue" value={String(data.notificationQueue)} detail="Pending delivery work" tone={data.notificationQueue?'amber':'green'} icon="notifications" />
    </MetricGrid><Banner tone="green" title="Read-only data connection active">Guarded notification actions and withdrawal processing are enabled. Processing does not send money.</Banner>
  </>}</AsyncState></>
}

function Pager({ page, total, limit, setPage }: { page:number; total:number; limit:number; setPage:(page:number)=>void }) {
  const pages = Math.max(1, Math.ceil(total / limit))
  return <div className="pager"><span>Page {page} of {pages} {MIDDLE_DOT} {total} records</span><div><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div></div>
}

const ORDER_STATUS_OPTIONS = ['awaiting_order', 'pending', 'cancelled', 'expired_unverified'] as const

interface OrderRow { orderId:string; customer:string; submittedAt:string; status:string; itemCount:number; pendingUsd:string; waitingFundingUsd:string; availableUsd:string; reservedUsd:string; paidUsd:string; providerAmountUsd:string|null;providerEstimatedCommissionUsd:string|null;estimatedCustomerCashbackUsd:string|null;commissionRates:string[];providerStatuses:string[]; lastSyncedAt:string|null; financiallyLocked:boolean; needsReview:boolean; consistencyState:string }
function OrdersPage() {
  const [params, setParams] = useSearchParams()
  const urlSearch = params.get('search') ?? ''
  const [search, setSearch] = useState(urlSearch)
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS)
  useEffect(() => {
    if (debouncedSearch.trim() !== urlSearch) {
      setParams(updateListQuery(params, 'search', debouncedSearch))
    }
  }, [debouncedSearch, params, setParams, urlSearch])
  useEffect(() => setSearch(urlSearch), [urlSearch])
  const page = readListPage(params)
  const status = params.get('status') ?? ''
  const providerStatus = params.get('providerStatus') ?? ''
  const cashbackState = params.get('cashbackState') ?? ''
  const needsReview = params.get('needsReview') ?? ''
  const userFiltered = params.has('user')
  const state = useApi<PageResult<OrderRow>>(
    buildAdminListPath('/api/admin/orders', params, ['search', 'status', 'user', 'providerStatus', 'cashbackState', 'needsReview']),
  )
  return <>
    <PageHeading title="Orders" description="Provider observations are provisional and separate from confirmed Cashly financial-state totals." />
    <div className="toolbar">
      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Exact parent or sub-order ID" />
      <select value={status} onChange={(event) => setParams(updateListQuery(params, 'status', event.target.value))} aria-label="Filter orders by claim status">
        <option value="">All claim statuses</option>
        {ORDER_STATUS_OPTIONS.map((value) => <option value={value} key={value}>{adminStatus('claim', value).label}</option>)}
      </select>
      <select value={providerStatus} onChange={(event) => setParams(updateListQuery(params, 'providerStatus', event.target.value))} aria-label="Filter orders by provider status">
        <option value="">All provider statuses</option>
        {['Payment Completed','Buyer Confirmed Receipt','Completed Settlement','Invalid'].map((value)=><option value={value} key={value}>{value}</option>)}
      </select>
      <select value={cashbackState} onChange={(event) => setParams(updateListQuery(params, 'cashbackState', event.target.value))} aria-label="Filter orders by cashback state">
        <option value="">All cashback states</option>
        {['pending','settled_waiting_withdrawal','available','reserved_for_withdrawal','paid','cancelled','reversed'].map((value)=><option value={value} key={value}>{adminStatus('cashback',value).label}</option>)}
      </select>
      <select value={needsReview} onChange={(event) => setParams(updateListQuery(params, 'needsReview', event.target.value))} aria-label="Filter orders by consistency state">
        <option value="">All consistency states</option><option value="true">Needs review</option><option value="false">No review warning</option>
      </select>
      {userFiltered && <button onClick={() => setParams(updateListQuery(params, 'user', ''))}>Clear customer filter</button>}
    </div>
    <AsyncState state={state}>{(data) => data.items.length === 0 ? <Empty /> : <>
      <DataTable heads={['Order','Customer','Claim status','Provider status','AliExpress reported amount','Provider est. commission','Est. customer cashback','Confirmed pending','Waiting funding','Available','Reserved','Paid','Items','Consistency','Last synchronized']}>
        {data.items.map((row) => <tr key={row.orderId}>
          <td className="primary"><Link className="table-link" to={`/orders/${row.orderId}`}>{row.orderId}</Link></td>
          <td>{row.customer}</td><td><Badge domain="claim" value={row.status}/></td><td>{row.providerStatuses.join(', ')||EMPTY_VALUE}</td>
          <td>{formatAdminAmount(row.providerAmountUsd,'USD')}</td><td>{formatAdminAmount(row.providerEstimatedCommissionUsd,'USD')}{row.commissionRates.length>0&&<span className="cell-note">Rate {row.commissionRates.join(', ')}</span>}</td>
          <td>{formatAdminAmount(row.estimatedCustomerCashbackUsd,'USD')}<span className="cell-note">Estimated · not financial balance</span></td>
          <td title="Cashback items in pending state with an authoritative cashback_amount snapshot">{usd(row.pendingUsd)}</td>
          <td title="Settled cashback waiting for confirmed funding">{usd(row.waitingFundingUsd)}</td>
          <td title="Funded cashback available to withdraw">{usd(row.availableUsd)}</td>
          <td title="Cashback reserved by an active withdrawal">{usd(row.reservedUsd)}</td>
          <td title="Cashback completed as paid">{usd(row.paidUsd)}</td><td>{row.itemCount}</td><td>{row.consistencyState}</td><td>{formatAdminDate(row.lastSyncedAt)}</td>
        </tr>)}
      </DataTable>
      <Pager {...data} setPage={(next) => setParams(updateListQuery(params, 'page', String(next)))}/>
    </>}</AsyncState>
  </>
}

interface OrderDetail {
  orderId:string; customer:string; status:string; submittedAt:string; updatedAt:string; canResync:boolean; canDelete:boolean; manualResyncAvailableAt:string|null
  items:Array<{number:number;subOrderId:string;state:string;amount:string|null;sourceCurrency:string|null;aliExpressStatus:string|null;providerCurrency:string|null;providerAmount:string|null;providerEstimatedCommission:string|null;estimatedCustomerCashback:string|null;customerShareBps:number;commissionRate:string|null;providerSettledCommission:string|null;completedSettlementAt:string|null;parentOrderId:string|null;firstSeenAt:string|null;lastSyncedAt:string|null;fundingState:string|null;withdrawalState:string|null;financialLockLevel:string;consistencyWarnings:string[]}>
  resyncHistory:Array<{startedAt:string;completedAt:string|null;actor:string;actorRole:string;requestId:string;reason:string;resultCode:string;claimBefore:string|null;claimAfter:string|null;changedOrderCount:number;itemsCreated:number;itemsSettled:number;itemsCancelled:number;itemsReversed:number;settlementIssues:number;warnings:string[];changedFields:string[]}>
  financialReconciliationConflicts:Array<{id:number;conflictType:string;reviewStatus:string;firstDetectedAt:string|null;lastObservedAt:string|null}>
}
function OrderDetailPage(){
  const {orderId=''}=useParams()
  const [refreshKey,setRefreshKey]=useState(0)
  const [message,setMessage]=useState('')
  const state=useApi<OrderDetail>(`/api/admin/orders/${encodeURIComponent(orderId)}`,refreshKey)
  return <>
    <Breadcrumb to="/orders" label="Back to Orders" />
    <PageHeading title="Order detail" description="Parent claim, cashback state, and guarded provider reconciliation."/>
    {message&&<section className="notice" role="status">{message}</section>}
    <AsyncState state={state}>{(data)=><>
      <DetailGrid items={[
        ['Parent Order ID',data.orderId],
        ['Customer',data.customer],
        ['Claim status',adminStatus('claim', data.status).label],
        ['Submitted',formatAdminDate(data.submittedAt)],
        ['Updated',formatAdminDate(data.updatedAt)],
        ['Items',String(data.items.length)],
      ]}/>
      <OrderResyncAction orderId={data.orderId} canResync={data.canResync}
        availableAt={data.manualResyncAvailableAt}
        onRefresh={(text)=>{setMessage(text);setRefreshKey((value)=>value+1)}}/>
      <OrderDeleteAction orderId={data.orderId} customer={data.customer} status={data.status}
        itemCount={data.items.length} canDelete={data.canDelete}/>
      {data.financialReconciliationConflicts.length>0&&<section className="notice error"><strong>Active financial reconciliation warning</strong><span>{data.financialReconciliationConflicts.length} committed-cashback discrepancy {data.financialReconciliationConflicts.length===1?'requires':'require'} finance review. Customer entitlement remains unchanged.</span>{data.financialReconciliationConflicts.map((conflict)=><Link key={conflict.id} to={`/financial-reconciliation/${conflict.id}`}>Review conflict #{conflict.id}</Link>)}</section>}
      {data.items.length === 0 ? <Empty title="No cashback items" description="AliExpress has not reported an eligible cashback item for this claim."/> :
        <DataTable heads={['Item','Sub-order','Provider status','AliExpress amount','Provider est. commission','Customer share','Est. customer cashback','Cashback state','Confirmed customer amount','Settlement','Last synchronized','Consistency']}>
          {data.items.map((item)=><tr key={item.number}><td>{item.number}</td><td>{item.subOrderId}</td><td>{item.aliExpressStatus??EMPTY_VALUE}</td><td>{formatAdminAmount(item.providerAmount,item.providerCurrency)}</td><td>{formatAdminAmount(item.providerEstimatedCommission,item.providerCurrency)}{item.commissionRate&&<span className="cell-note">Rate {item.commissionRate}</span>}</td><td>{item.customerShareBps/100}%</td><td>{formatAdminAmount(item.estimatedCustomerCashback,item.providerCurrency)}<span className="cell-note">Estimated · provisional</span></td><td><Badge domain="cashback" value={item.state}/></td><td>{formatAdminAmount(item.amount,item.sourceCurrency)}</td><td>{item.completedSettlementAt?formatAdminDate(item.completedSettlementAt):'Not settled'}</td><td>{formatAdminDate(item.lastSyncedAt)}</td><td>{item.consistencyWarnings.length?item.consistencyWarnings.join('; '):'Healthy'}</td></tr>)}
        </DataTable>}
      <section className="status-panel block"><h2>Manual re-check history</h2>
        {data.resyncHistory.length===0?<InlineEmpty text="No manual order re-check has been recorded."/>:<DataTable heads={['Started','Result','Actor','Reason','Claim change','Changed fields','Warnings','Reference']}>
          {data.resyncHistory.map((entry)=><tr key={entry.requestId}><td>{formatAdminDate(entry.startedAt)}</td><td>{entry.resultCode.replaceAll('_',' ')}</td><td>{entry.actor}</td><td>{entry.reason}</td><td>{entry.claimBefore??EMPTY_VALUE} → {entry.claimAfter??EMPTY_VALUE}</td><td>{entry.changedFields.join(', ')||EMPTY_VALUE}</td><td>{entry.warnings.join(', ')||EMPTY_VALUE}</td><td>{entry.requestId}</td></tr>)}
        </DataTable>}
      </section>
    </>}</AsyncState>
  </>
}

function conflictLabel(value:string){return value.replaceAll('_',' ').replace(/^./,(character)=>character.toUpperCase())}
function formatExactDifference(value:string|null,currency:string|null){
  if(value===null)return 'Not directly comparable'
  return value.startsWith('-')?`−${formatAdminAmount(value.slice(1),currency)}`:formatAdminAmount(value,currency)
}
interface FinancialConflictRow {
  id:number;claimId:number;parentOrderId:string;subOrderId:string;cashbackItemId:number;customerId:number;customer:string
  conflictType:string;providerStatus:string;cashbackState:string;committedCashbackAmount:string|null;committedCurrency:string|null
  committedSourceCommission:string|null;providerSourceCommission:string|null;providerCashbackEquivalent:string|null;providerCurrency:string|null
  cashbackDifference:string|null;amountsComparable:boolean;firstDetectionSource:string;lastDetectionSource:string;reviewStatus:string
  firstDetectedAt:string|null;lastObservedAt:string|null;acknowledgedAt:string|null;acknowledgedBy:string|null;acknowledgementNote:string|null
  resolvedExternalAt:string|null;resolvedExternalBy:string|null;resolutionNote:string|null;stale:boolean;staleThresholdHours:number;noCustomerBalanceChange:boolean
}
const CONFLICT_TYPES=['provider_invalid_after_funding','provider_reversal_after_reservation','provider_reversal_after_payment','commission_reduced_after_funding','settlement_amount_changed_after_funding','settlement_currency_changed_after_funding'] as const
interface FinancialConflictPage extends PageResult<FinancialConflictRow>{metrics:{openCount:number;oldestOpenAt:string|null;detectedLast24Hours:number;staleThresholdHours:number}}
function LegacyFinancialReconciliationPage(){
  const [params,setParams]=useSearchParams();const page=readListPage(params)
  const state=useApi<FinancialConflictPage>(buildAdminListPath('/api/admin/financial-reconciliation',params,['reviewStatus','conflictType','cashbackState','providerStatus','detectionSource','ageHours','user','order']))
  const field=(key:ListQueryKey)=>params.get(key)??''
  return <><PageHeading title="Financial Reconciliation" description="Provider discrepancies against financially committed cashback. This queue never changes customer entitlement."/>
    <div className="toolbar">
      <select value={field('reviewStatus')||'open'} onChange={(event)=>setParams(updateListQuery(params,'reviewStatus',event.target.value))} aria-label="Filter by review status"><option value="open">Open</option><option value="acknowledged">Acknowledged</option><option value="resolved_external">Resolved externally</option><option value="all">All statuses</option></select>
      <select value={field('conflictType')} onChange={(event)=>setParams(updateListQuery(params,'conflictType',event.target.value))} aria-label="Filter by conflict type"><option value="">All conflict types</option>{CONFLICT_TYPES.map((value)=><option key={value} value={value}>{conflictLabel(value)}</option>)}</select>
      <select value={field('cashbackState')} onChange={(event)=>setParams(updateListQuery(params,'cashbackState',event.target.value))} aria-label="Filter by cashback state"><option value="">All committed states</option>{['available','reserved_for_withdrawal','paid'].map((value)=><option key={value} value={value}>{adminStatus('cashback',value).label}</option>)}</select>
      <select value={field('providerStatus')} onChange={(event)=>setParams(updateListQuery(params,'providerStatus',event.target.value))} aria-label="Filter by provider status"><option value="">All provider statuses</option>{['Payment Completed','Buyer Confirmed Receipt','Completed Settlement','Invalid'].map((value)=><option key={value}>{value}</option>)}</select>
      <select value={field('detectionSource')} onChange={(event)=>setParams(updateListQuery(params,'detectionSource',event.target.value))} aria-label="Filter by detection source"><option value="">All detection sources</option><option value="scheduled">Scheduled sync</option><option value="manual_future">Manual re-check</option></select>
      <input value={field('order')} onChange={(event)=>setParams(updateListQuery(params,'order',event.target.value))} placeholder="Exact parent or sub-order ID" aria-label="Filter by exact order ID"/>
      <input value={field('user')} onChange={(event)=>setParams(updateListQuery(params,'user',event.target.value))} placeholder="Customer record ID" inputMode="numeric" aria-label="Filter by customer record ID"/>
      <input value={field('ageHours')} onChange={(event)=>setParams(updateListQuery(params,'ageHours',event.target.value))} placeholder="Minimum age (hours)" inputMode="numeric" aria-label="Filter by minimum age"/>
    </div>
    <AsyncState state={state}>{(data)=><><div className="metric-grid"><article className="metric-card"><span>Open conflicts</span><strong>{data.metrics.openCount}</strong><small>Requires finance review</small></article><article className="metric-card"><span>Oldest open conflict</span><strong>{formatAdminDate(data.metrics.oldestOpenAt)}</strong><small>Stale after {data.metrics.staleThresholdHours} hours</small></article><article className="metric-card"><span>Detected in last 24 hours</span><strong>{data.metrics.detectedLast24Hours}</strong><small>Scheduled and manual sources</small></article></div>
      {data.items.length===0?<Empty title="No reconciliation conflicts" description="No provider discrepancy matched this queue view."/>:<><DataTable heads={['Conflict','Age','Order','Customer','Category','Cashback','Committed amount','Provider','Difference','Source','Review status']}>
        {data.items.map((row)=><tr key={row.id}><td className="primary"><Link className="table-link" to={`/financial-reconciliation/${row.id}`}>#{row.id}</Link></td><td>{formatAdminDate(row.firstDetectedAt)}{row.stale?' · stale':''}</td><td><Link to={`/orders/${row.parentOrderId}`}>{row.parentOrderId}</Link><br/><small>{row.subOrderId}</small></td><td>{row.customer}</td><td>{conflictLabel(row.conflictType)}</td><td>{adminStatus('cashback',row.cashbackState).label}</td><td>{formatAdminAmount(row.committedCashbackAmount,row.committedCurrency)}</td><td>{row.providerStatus}</td><td>{row.amountsComparable?formatExactDifference(row.cashbackDifference,row.committedCurrency):'Not directly comparable'}</td><td>{row.lastDetectionSource==='scheduled'?'Scheduled sync':'Manual re-check'}</td><td>{conflictLabel(row.reviewStatus)}</td></tr>)}
      </DataTable><Pager {...data} setPage={(next)=>setParams(updateListQuery(params,'page',String(next)))}/></>}</>}</AsyncState>
  </>
}

interface FinancialConflictDetail extends FinancialConflictRow{
  canReview:boolean
  funding:Array<{batchId:number;status:string;currency:string;amount:string|null;includedAt:string|null}>
  withdrawals:Array<{withdrawalId:number;status:string;amountUsd:string|null;requestedAt:string|null;paidAt:string|null}>
  reviews:Array<{action:string;previousStatus:string;resultingStatus:string;actor:string;actorRole:string;requestId:string;reason:string;reviewedAt:string|null}>
  audit:Array<{actor:string;actorRole:string;actionType:string;requestId:string;reason:string;outcome:string;beforeState:string|null;afterState:string|null;errorCategory:string|null;occurredAt:string|null}>
}
function LegacyFinancialReconciliationDetailPage(){
  const {id=''}=useParams();const [refreshKey,setRefreshKey]=useState(0);const [message,setMessage]=useState('')
  const state=useApi<FinancialConflictDetail>(`/api/admin/financial-reconciliation/${encodeURIComponent(id)}`,refreshKey)
  return <><Breadcrumb to="/financial-reconciliation" label="Back to Financial Reconciliation"/><PageHeading title="Reconciliation conflict" description="Finance review of provider observations versus an immutable committed cashback snapshot."/>{message&&<section className="notice" role="status">{message}</section>}<AsyncState state={state}>{(data)=><>
    <section className="notice error"><strong>NO CUSTOMER BALANCE CHANGE HAS BEEN PERFORMED.</strong><span>This record is operational visibility only. Review status cannot alter cashback, funding, withdrawals, or paid history.</span></section>
    <DetailGrid items={[["Conflict",`#${data.id}`],["Review status",conflictLabel(data.reviewStatus)],["Category",conflictLabel(data.conflictType)],["Parent order",data.parentOrderId],["Sub-order",data.subOrderId],["Customer",data.customer],["Cashback state",adminStatus('cashback',data.cashbackState).label],["First detected",formatAdminDate(data.firstDetectedAt)],["Last observed",formatAdminDate(data.lastObservedAt)],["Detection source",data.lastDetectionSource==='scheduled'?'Scheduled sync':'Manual re-check']]}/>
    <div className="split-grid"><section className="status-panel block"><h2>Immutable committed snapshot</h2><div className="summary-row"><span>Customer cashback</span><strong>{formatAdminAmount(data.committedCashbackAmount,data.committedCurrency)}</strong></div><div className="summary-row"><span>Provider commission at commitment</span><strong>{formatAdminAmount(data.committedSourceCommission,data.committedCurrency)}</strong></div></section><section className="status-panel block"><h2>Current provider observation</h2><div className="summary-row"><span>Status</span><strong>{data.providerStatus}</strong></div><div className="summary-row"><span>Provider commission</span><strong>{formatAdminAmount(data.providerSourceCommission,data.providerCurrency)}</strong></div><div className="summary-row"><span>Comparable cashback equivalent</span><strong>{data.amountsComparable?formatAdminAmount(data.providerCashbackEquivalent,data.providerCurrency):'Not directly comparable'}</strong></div><div className="summary-row"><span>Difference</span><strong>{data.amountsComparable?formatExactDifference(data.cashbackDifference,data.committedCurrency):'Not directly comparable'}</strong></div></section></div>
    <FinancialReconciliationActions conflictId={data.id} reviewStatus={data.reviewStatus} canReview={data.canReview} onComplete={(text)=>{setMessage(text);setRefreshKey((value)=>value+1)}}/>
    <section className="status-panel block"><h2>Financial relationships</h2><p>Cashback item #{data.cashbackItemId} · Claim #{data.claimId}</p>{data.funding.length===0?<InlineEmpty text="No funding relationship found."/>:<DataTable heads={['Funding batch','Status','Amount','Included']} >{data.funding.map((entry)=><tr key={entry.batchId}><td><Link to={`/funding/${entry.batchId}`}>#{entry.batchId}</Link></td><td>{entry.status}</td><td>{formatAdminAmount(entry.amount,entry.currency)}</td><td>{formatAdminDate(entry.includedAt)}</td></tr>)}</DataTable>}{data.withdrawals.length===0?<InlineEmpty text="No withdrawal relationship found."/>:<DataTable heads={['Withdrawal','Status','Mapped amount','Requested','Paid']} >{data.withdrawals.map((entry)=><tr key={entry.withdrawalId}><td><Link to={`/withdrawals/${entry.withdrawalId}`}>#{entry.withdrawalId}</Link></td><td>{entry.status}</td><td>{usd(entry.amountUsd)}</td><td>{formatAdminDate(entry.requestedAt)}</td><td>{formatAdminDate(entry.paidAt)}</td></tr>)}</DataTable>}</section>
    <section className="status-panel block"><h2>Review history</h2>{data.reviews.length===0?<InlineEmpty text="No finance review action recorded."/>:<DataTable heads={['When','Action','Actor','State change','Note','Reference']}>{data.reviews.map((entry)=><tr key={`${entry.requestId}-${entry.reviewedAt}`}><td>{formatAdminDate(entry.reviewedAt)}</td><td>{conflictLabel(entry.action)}</td><td>{entry.actor}</td><td>{conflictLabel(entry.previousStatus)} → {conflictLabel(entry.resultingStatus)}</td><td>{entry.reason}</td><td>{entry.requestId}</td></tr>)}</DataTable>}</section>
    <section className="status-panel block"><h2>Detection and audit history</h2><DataTable heads={['When','Event','Actor','Outcome','State','Category']}>{data.audit.map((entry)=><tr key={`${entry.requestId}-${entry.occurredAt}`}><td>{formatAdminDate(entry.occurredAt)}</td><td>{conflictLabel(entry.actionType)}</td><td>{entry.actor}</td><td>{entry.outcome}</td><td>{entry.beforeState??EMPTY_VALUE} → {entry.afterState??EMPTY_VALUE}</td><td>{entry.errorCategory?conflictLabel(entry.errorCategory):EMPTY_VALUE}</td></tr>)}</DataTable></section>
  </>}</AsyncState></>
}

interface WithdrawalRow { id:number;amountUsd:string;method:string;status:string;requestedAt:string;updatedAt:string;customer:string;destination:string;network:string|null;operator:string|null;itemCount:number;allocationCount:number;methodSummary:string|null }
const WITHDRAWAL_STATUS_OPTIONS = ['requested', 'processing', 'paid', 'rejected', 'cancelled', 'failed'] as const

function WithdrawalsPage(){
  const [params,setParams]=useSearchParams()
  const page=readListPage(params)
  const status=params.get('status')??''
  const userFiltered=params.has('user')
  const state=useApi<PageResult<WithdrawalRow>>(buildAdminListPath('/api/admin/withdrawals',params,['status','user']))
  return <>
    <PageHeading title="Withdrawals" description="Read-only customer withdrawal history; destinations remain masked."/>
    <div className="toolbar">
      <select value={status} onChange={(event)=>setParams(updateListQuery(params,'status',event.target.value))} aria-label="Filter withdrawals by status">
        <option value="">All withdrawal statuses</option>
        {WITHDRAWAL_STATUS_OPTIONS.map((value)=><option value={value} key={value}>{adminStatus('withdrawal',value).label}</option>)}
      </select>
      {userFiltered&&<button onClick={()=>setParams(updateListQuery(params,'user',''))}>Clear customer filter</button>}
    </div>
    <AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<>
      <DataTable heads={['Request','Amount','Method','Status','Requested','Updated','Customer','Destination']}>
        {data.items.map((row)=><tr key={row.id}><td className="primary"><Link className="table-link" to={`/withdrawals/${row.id}`}>#{row.id}</Link></td><td>{usd(row.amountUsd)}</td><td>{row.methodSummary??payoutMethodLabel(row.method)}</td><td><Badge domain="withdrawal" value={row.status}/></td><td>{formatAdminDate(row.requestedAt)}</td><td>{formatAdminDate(row.updatedAt)}</td><td>{row.customer}</td><td>{row.destination}</td></tr>)}
      </DataTable>
      <Pager {...data} setPage={(next)=>setParams(updateListQuery(params,'page',String(next)))}/>
    </>}</AsyncState>
  </>
}
interface WithdrawalDetail extends WithdrawalRow {
  currency:string;processingAt:string|null;rejectedAt:string|null;mappedSnapshotTotalUsd:string;mappedCurrentTotalUsd:string;reservedCashbackUsd:string;payoutExists:boolean
  startProcessingEligible:boolean;canStartProcessing:boolean;processingEligibilityReason:string
  rejectionEligible:boolean;canReject:boolean;rejectionEligibilityReason:string;cashbackReleased:boolean;consistencyWarnings:string[]
  canRevealDestination:boolean
  canMarkPaidUsdt:boolean
  canMarkPaidMobile:boolean
  canMarkFailed:boolean
  canFinalize?: boolean
  mappedItems:Array<{number:number;state:string;snapshotAmountUsd:string;currentAmount:string|null;currency:string|null}>
  allocationModel:string;allocations:WithdrawalAllocationView[];allocationSummary:WithdrawalAllocationSummaryView
  actionHistory:NotificationAuditEntry[]
}
function WithdrawalDetailPage(){
  const {id=''}=useParams()
  const [refreshKey,setRefreshKey]=useState(0)
  const [message,setMessage]=useState('')
  const state=useApi<WithdrawalDetail>(`/api/admin/withdrawals/${encodeURIComponent(id)}`,refreshKey)
  return <>
    <Breadcrumb to="/withdrawals" label="Back to Withdrawals"/>
    <PageHeading title="Withdrawal detail" description="Reserved cashback consistency and guarded processing; destinations remain masked."/>
    {message&&<section className="notice" role="status">{message}</section>}
    <AsyncState state={state}>{(data)=><><DetailGrid items={[
      ['Request',`#${data.id}`],['Amount',usd(data.amountUsd)],['Method',payoutMethodLabel(data.method)],
      ['Status',adminStatus('withdrawal',data.status).label],['Customer',data.customer],['Destination',data.destination],
      ['Network / operator',data.network??data.operator??EMPTY_VALUE],['Requested',formatAdminDate(data.requestedAt)],
      ['Updated',formatAdminDate(data.updatedAt)],['Processing started',formatAdminDate(data.processingAt)],['Rejected',formatAdminDate(data.rejectedAt)],['Cashback items',String(data.itemCount)],
      ['Currency',data.currency],['Mapped cashback snapshot',usd(data.mappedSnapshotTotalUsd)],['Payout exists',data.payoutExists?'Yes':'No'],
      ['Processing eligibility',data.startProcessingEligible?'Eligible (database rechecks required)':data.processingEligibilityReason==='not_requested'?'Withdrawal is not requested':'Consistency checks failed'],
      ['Rejection eligibility',data.rejectionEligible?'Eligible (database rechecks required)':data.rejectionEligibilityReason==='not_requested'?'Withdrawal is not requested':'Consistency checks failed'],
      ['Cashback released',data.cashbackReleased?'Yes':'No'],
    ]}/>
      {data.consistencyWarnings.length>0&&<section className="notice error"><strong>Consistency warnings</strong><ul>{data.consistencyWarnings.map(warning=><li key={warning}>{warning}</li>)}</ul></section>}
      <StartWithdrawalProcessing key={data.id} withdrawal={data} onRefresh={text=>{setMessage(text);setRefreshKey(value=>value+1)}}/>
      <RejectWithdrawal key={'reject-'+data.id} withdrawal={data} onRefresh={text=>{setMessage(text);setRefreshKey(value=>value+1)}}/>
      <section className="status-panel block"><h2>Mapped cashback</h2>{data.mappedItems.length===0?<InlineEmpty text="No mapped cashback items."/>:<DataTable heads={['Item','Current state','Snapshot (USD)','Current amount']}>
        {data.mappedItems.map(item=><tr key={item.number}><td>{item.number}</td><td><Badge domain="cashback" value={item.state}/></td><td>{usd(item.snapshotAmountUsd)}</td><td>{formatAdminAmount(item.currentAmount,item.currency)}</td></tr>)}
      </DataTable>}</section>
      <WithdrawalAllocationsPanel parentAmountUsd={data.amountUsd} allocations={data.allocations}
        summary={data.allocationSummary} withdrawalId={data.id}
        canRevealDestination={data.canRevealDestination}
        canMarkPaidUsdt={data.canMarkPaidUsdt}
        canMarkPaidMobile={data.canMarkPaidMobile}
        canMarkFailed={data.canMarkFailed}
        canFinalize={data.canFinalize}
        onRefresh={text=>{if(text)setMessage(text);setRefreshKey(value=>value+1)}}/>
      <section className="status-panel block"><h2>Admin withdrawal history</h2>{data.actionHistory.length===0?<InlineEmpty text="No web-admin withdrawal action recorded."/>:<DataTable heads={['Time','Action','Allocation','Actor','Role','Outcome','Reason','Before','After','Reference']}>
        {data.actionHistory.map(entry=><tr key={entry.requestId}><td>{formatAdminDate(entry.occurredAt)}</td><td>{entry.actionType}</td><td>{entry.allocationId===null?EMPTY_VALUE:'#'+entry.allocationId}</td><td>{entry.actor}</td><td>{entry.actorRole}</td><td>{entry.outcome}</td><td>{entry.reason}</td><td>{entry.beforeState??EMPTY_VALUE}</td><td>{entry.afterState??EMPTY_VALUE}</td><td>{entry.requestId}</td></tr>)}
      </DataTable>}</section>
    </>}</AsyncState>
  </>
}

interface FundingCandidate{id:number;subOrderId:string;orderId:string;customer:string;amount:string;currency:string;sourceCommission:string|null;commissionBasis:string|null;settledAt:string|null;alreadySelected:boolean;hasOpenConflict:boolean}
function exactMoneyEqual(left:string,right:string){const normalize=(value:string)=>{const match=/^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value.trim());if(!match)return null;const fraction=(match[2]??'').replace(/0+$/,'');return `${match[1]}${fraction?'.'+fraction:''}`};const a=normalize(left),b=normalize(right);return a!==null&&b!==null&&a===b}
function CreateFundingDraft(){
  const [currency,setCurrency]=useState('USD');const [refresh,setRefresh]=useState(0);const [selected,setSelected]=useState<number[]>([]);const [reason,setReason]=useState('');const [busy,setBusy]=useState(false);const [message,setMessage]=useState('')
  const state=useApi<{items:FundingCandidate[]}>(`/api/admin/funding-eligible?currency=${encodeURIComponent(currency)}`,refresh)
  const create=async()=>{if(!selected.length||reason.trim().length<3||!window.confirm(`Create a draft with ${selected.length} selected ${currency} items? This does not make cashback available.`))return
    setBusy(true);setMessage('');try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');const result=await adminPost<{batchId:number}>('/api/admin/actions/funding/drafts',{currency,cashbackItemIds:selected,reason:reason.trim(),idempotencyKey:crypto.randomUUID(),confirmSelection:true},csrf.csrfToken);window.location.assign(`/funding/${result.batchId}`)}catch(error){setMessage(error instanceof Error?error.message:'Draft creation failed');if(error instanceof AdminApiError&&error.status===409)setRefresh((v)=>v+1)}finally{setBusy(false)}}
  return <section className="status-panel block"><h2>Create funding draft</h2><p>Select exact settled cashback items. Creation only reserves them into an untouched draft; it does not make funds available.</p><div className="toolbar"><label>Currency <input value={currency} onChange={(event)=>{setCurrency(event.target.value.toUpperCase());setSelected([])}} maxLength={12}/></label><label>Finance reason <input value={reason} onChange={(event)=>setReason(event.target.value)} maxLength={500}/></label></div><AsyncState state={state}>{(data)=>data.items.length===0?<InlineEmpty text="No settled funding candidates in this currency."/>:<DataTable heads={['Select','Parent / sub-order','Customer','Settled cashback','Settlement snapshot','Settled at','Conflict']}>
    {data.items.map((item)=><tr key={item.id}><td><input type="checkbox" aria-label={`Select cashback item ${item.id}`} disabled={item.alreadySelected||item.hasOpenConflict} checked={selected.includes(item.id)} onChange={(event)=>setSelected((old)=>event.target.checked?[...old,item.id]:old.filter((id)=>id!==item.id))}/></td><td>{item.orderId} / {item.subOrderId}</td><td>{item.customer}</td><td>{formatAdminAmount(item.amount,item.currency)}</td><td>{item.sourceCommission===null?EMPTY_VALUE:`${formatAdminAmount(item.sourceCommission,item.currency)} via ${item.commissionBasis??'snapshot'}`}</td><td>{formatAdminDate(item.settledAt)}</td><td>{item.alreadySelected?'Reserved by active or confirmed batch':item.hasOpenConflict?'Open financial conflict':'Clear'}</td></tr>)}
  </DataTable>}</AsyncState><button type="button" className="primary-button" disabled={busy||!selected.length||reason.trim().length<3} onClick={create}>{busy?'Creating…':'Create selected draft'}</button>{message&&<p role="status">{message}</p>}</section>
}

interface FundingRow{id:number;status:string;currency:string;fundedCashbackTotal:string|null;itemCount:number;createdAt:string;confirmedAt:string|null;receivedAt:string|null;cancelledAt?:string|null;hasOpenConflict?:boolean;stale?:boolean;blocked?:boolean;readiness?:string}
interface FundingMetrics{draftCount:number;staleDraftCount:number;blockedDraftCount:number;confirmedLast30Days:number;staleThresholdDays:number;eligibleByCurrency:Array<{currency:string;itemCount:number;exactTotal:string}>}
interface FundingPageData extends PageResult<FundingRow>{canCreate:boolean;metrics:FundingMetrics}
function FundingPage(){
  const [params,setParams]=useSearchParams()
  const state=useApi<FundingPageData>(buildAdminListPath('/api/admin/funding',params,['status','currency','createdFrom','createdTo','confirmedFrom','confirmedTo','stale','readiness']))
  const filter=(name:ListQueryKey,value:string)=>setParams(updateListQuery(params,name,value))
  return <>
    <PageHeading title="Funding" description="Finance confirms funds received externally; this application never initiates affiliate payments."/>
    <AsyncState state={state}>{(data)=><>
      <div className="metric-grid four">
        {[["Eligible items by currency",data.metrics.eligibleByCurrency.map(x=>`${x.currency}: ${x.itemCount} · ${formatAdminAmount(x.exactTotal,x.currency)}`).join(' / ')||'None'],["Draft batches",data.metrics.draftCount],["Stale drafts",data.metrics.staleDraftCount],["Blocked drafts",data.metrics.blockedDraftCount],["Confirmed (30 days)",data.metrics.confirmedLast30Days]].map(([label,value])=><article className="metric-card" key={String(label)}><span>{label}</span><strong>{value}</strong><small>Read-only operational summary · stale after {data.metrics.staleThresholdDays} days</small></article>)}
      </div>
    </>}</AsyncState>
    <div className="toolbar funding-filters">
      <select value={params.get('status')??''} onChange={(event)=>filter('status',event.target.value)} aria-label="Filter funding status"><option value="">All statuses</option>{['draft','confirmed','cancelled'].map((value)=><option key={value} value={value}>{value}</option>)}</select>
      <input value={params.get('currency')??''} onChange={(event)=>filter('currency',event.target.value.toUpperCase())} placeholder="Currency" aria-label="Filter funding currency" maxLength={12}/>
      <label>Created from <input type="date" value={params.get('createdFrom')??''} onChange={(event)=>filter('createdFrom',event.target.value)}/></label><label>Created to <input type="date" value={params.get('createdTo')??''} onChange={(event)=>filter('createdTo',event.target.value)}/></label>
      <label>Confirmed from <input type="date" value={params.get('confirmedFrom')??''} onChange={(event)=>filter('confirmedFrom',event.target.value)}/></label><label>Confirmed to <input type="date" value={params.get('confirmedTo')??''} onChange={(event)=>filter('confirmedTo',event.target.value)}/></label>
      <select value={params.get('stale')??''} onChange={(event)=>filter('stale',event.target.value)} aria-label="Filter stale drafts"><option value="">Any age</option><option value="true">Stale drafts</option><option value="false">Not stale</option></select>
      <select value={params.get('readiness')??''} onChange={(event)=>filter('readiness',event.target.value)} aria-label="Filter funding readiness"><option value="">Any readiness</option><option value="ready">Ready</option><option value="blocked">Blocked</option><option value="stale">Stale / review</option></select>
    </div>
    <AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<>
      <DataTable heads={['Batch','Created','Status','Currency','Customer cashback','Items','Readiness','Received','Confirmed']}>
        {data.items.map((row)=><tr key={row.id}><td className="primary"><Link className="table-link" to={`/funding/${row.id}`}>#{row.id}</Link></td><td>{formatAdminDate(row.createdAt)}</td><td><Badge domain="funding" value={row.status}/></td><td>{row.currency}</td><td>{formatAdminAmount(row.fundedCashbackTotal,row.currency)}</td><td>{row.itemCount}</td><td>{row.status!=='draft'?'Terminal':row.blocked||row.hasOpenConflict?'Blocked':row.stale?'Stale — review required':'Ready'}</td><td>{formatAdminDate(row.receivedAt)}</td><td>{formatAdminDate(row.confirmedAt)}</td></tr>)}
      </DataTable>
      <Pager {...data} setPage={(next)=>setParams(updateListQuery(params,'page',String(next)))}/>
    </>}</AsyncState>
    {state.data?.canCreate&&<CreateFundingDraft/>}
  </>
}

interface FundingDetail extends FundingRow {
  source:string
  grossWithdrawalAmount:string|null
  withdrawalFee:string|null
  netReceivedAmount:string|null
  eligibilityCutoffAt:string
  updatedAt:string
  canConfirm:boolean;canCancel:boolean;readinessEligible:boolean
  cancellationReason:string|null;externalReference:string|null;readinessBlockers:string[];readinessState:string;draftAgeDays:number;staleThresholdDays:number;stale:boolean;audit:Array<{occurredAt:string|null;actor:string;actorRole:string;action:string;requestId:string;reason:string;outcome:string;beforeState:string|null;afterState:string|null}>
  items:Array<{number:number;cashbackItemId:number;claimId:number;subOrderId:string;orderId:string;customer:string;state:string;amount:string;currency:string;includedAt:string;sourceCommission:string|null;commissionBasis:string|null;settledAt:string|null;currentAmount:string|null;sourceCurrency:string|null;hasOpenConflict:boolean;ready:boolean;reservationState:string}>
}
function FundingBatchActions({data,onDone}:{data:FundingDetail;onDone:()=>void}){
  const [reason,setReason]=useState('');const [net,setNet]=useState('');const [externalReference,setExternalReference]=useState('');const [staleReviewed,setStaleReviewed]=useState(false);const [busy,setBusy]=useState(false);const [message,setMessage]=useState('')
  const mutate=async(kind:'confirm'|'cancel')=>{
    if(reason.trim().length<3)return
    if(kind==='confirm'&&!exactMoneyEqual(net,data.fundedCashbackTotal??'')){setMessage('The received amount must exactly match the frozen batch total.');return}
    const label=kind==='confirm'?'Confirm only after the affiliate funds represented by this batch have actually been received. The selected settled cashback will become available.':'Cancel this untouched draft? Its selected items remain settled and unavailable.'
    if(!window.confirm(label))return
    setBusy(true);setMessage('')
    try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');const body=kind==='confirm'?{netReceivedAmount:net,externalReference,reason:reason.trim(),idempotencyKey:crypto.randomUUID(),confirmFundsReceived:true}:{reason:reason.trim(),idempotencyKey:crypto.randomUUID(),confirmCancel:true};await adminPost(`/api/admin/actions/funding/${data.id}/${kind}`,body,csrf.csrfToken);setMessage(kind==='confirm'?'Funding confirmed; cashback is now available.':'Draft cancelled; cashback remains settled.');onDone()}
    catch(error){setMessage(error instanceof Error?error.message:'Funding action failed.');if(error instanceof AdminApiError&&error.status===409)onDone()}finally{setBusy(false)}
  }
  if(data.status!=='draft'||(!data.canConfirm&&!data.canCancel))return null
  return <section className="status-panel block"><h2>Finance actions</h2>
    {data.canConfirm&&<div className="action-form"><p><strong>Confirm only after the affiliate funds represented by this batch have actually been received.</strong> The application does not verify receipt with a bank or provider and does not initiate a payment.</p><p>Selected cashback total: {formatAdminAmount(data.fundedCashbackTotal,data.currency)}. The received amount must match exactly; partial or excess receipt is not supported.</p>{data.stale&&<label><input type="checkbox" checked={staleReviewed} onChange={(event)=>setStaleReviewed(event.target.checked)}/> I reviewed this stale draft's item eligibility and frozen snapshots again.</label>}<label>Exact net amount received <input value={net} onChange={(event)=>setNet(event.target.value)} inputMode="decimal" placeholder="0.00"/></label><label>External receipt reference <input value={externalReference} onChange={(event)=>setExternalReference(event.target.value.replace(/\s+/g,' ').trimStart())} maxLength={200}/></label><label>Mandatory finance reason <input value={reason} onChange={(event)=>setReason(event.target.value)} maxLength={500}/></label><button type="button" className="primary-button" disabled={busy||!data.readinessEligible||(data.stale&&!staleReviewed)||!exactMoneyEqual(net,data.fundedCashbackTotal??'')||!externalReference.trim()||reason.trim().length<3} onClick={()=>mutate('confirm')}>{busy?'Submitting…':'Confirm funds received'}</button></div>}
    {data.canCancel&&<div className="action-form"><label>Reason for cancellation <input value={reason} onChange={(event)=>setReason(event.target.value)} maxLength={500}/></label><button type="button" className="secondary-button" disabled={busy||reason.trim().length<3} onClick={()=>mutate('cancel')}>Cancel untouched draft</button></div>}
    {message&&<p role="status">{message}</p>}
  </section>
}
function FundingDetailPage(){
  const {id=''}=useParams()
  const [refresh,setRefresh]=useState(0)
  const state=useApi<FundingDetail>(`/api/admin/funding/${id}`,refresh)
  return <>
    <Breadcrumb to="/funding" label="Back to Funding"/>
    <PageHeading title="Funding detail" description="Review frozen settled-cashback snapshots. Confirmation records externally received funds; it does not send payment."/>
    <AsyncState state={state}>{(data)=><>
      <DetailGrid items={[
        ['Batch',`#${data.id}`],['Status',adminStatus('funding',data.status).label],['Source',data.source],
        ['Gross received',formatAdminAmount(data.grossWithdrawalAmount,data.currency)],
        ['Fees',formatAdminAmount(data.withdrawalFee,data.currency)],
        ['Net received',formatAdminAmount(data.netReceivedAmount,data.currency)],
        ['Customer cashback',formatAdminAmount(data.fundedCashbackTotal,data.currency)],
        ['Item coverage',`${data.items.length} of ${data.itemCount}`],
        ['Received',formatAdminDate(data.receivedAt)],['Eligibility cutoff',formatAdminDate(data.eligibilityCutoffAt)],
        ['Created',formatAdminDate(data.createdAt)],['Draft age',data.status==='draft'?`${data.draftAgeDays} days`:'—'],['Confirmed',formatAdminDate(data.confirmedAt)],['Cancelled',formatAdminDate(data.cancelledAt??null)],['External receipt reference',data.externalReference??EMPTY_VALUE],['Readiness',data.status!=='draft'?'Terminal':data.readinessState==='ready'?'Ready':data.readinessState==='stale_review_required'?'Stale — review required':'Blocked'],
      ]}/>
      {data.status==='draft'&&data.stale&&<section className="notice"><strong>Stale draft — review before confirmation</strong><span>This draft is older than {data.staleThresholdDays} days. Recheck each item, snapshot, conflict, and the external receipt. It has not been changed automatically.</span></section>}
      {data.status==='draft'&&data.readinessBlockers.length>0&&<section className="notice error"><strong>Funding readiness blockers</strong>{data.readinessBlockers.map((blocker)=><span key={blocker}>{blocker}</span>)}<span>Cashback remains settled and unavailable until a valid confirmation succeeds.</span></section>}
      {data.cancellationReason&&<section className="notice"><strong>Cancellation reason</strong><span>{data.cancellationReason}</span></section>}
      <FundingBatchActions data={data} onDone={()=>setRefresh((value)=>value+1)}/>
      {data.items.length===0?<Empty title="No included items" description="This funding batch does not currently cover cashback items."/>:
        <DataTable heads={['Cashback item','Parent / sub-order','Claim','Customer','Cashback state','Funding snapshot','Commission snapshot','Settled','Selection history','Current status']}>
          {data.items.map((item)=><tr key={item.number}><td>#{item.cashbackItemId}</td><td><Link className="table-link" to={`/orders/${item.orderId}`}>{item.orderId}</Link> / {item.subOrderId}</td><td>#{item.claimId}</td><td>{item.customer}</td><td><Badge domain="cashback" value={item.state}/></td><td>{formatAdminAmount(item.amount,item.currency)}</td><td>{item.sourceCommission===null?EMPTY_VALUE:`${item.sourceCommission} (${item.commissionBasis??'basis unavailable'})`}</td><td>{formatAdminDate(item.settledAt)}</td><td>{item.reservationState}</td><td>{item.currentAmount===null?EMPTY_VALUE:`${formatAdminAmount(item.currentAmount,item.sourceCurrency)} · ${item.sourceCurrency}`}{item.hasOpenConflict&&<strong> · unresolved financial conflict</strong>}</td></tr>)}
        </DataTable>}
      <section className="status-panel block"><h2>Funding action history</h2>{data.audit.length===0?<InlineEmpty text="No finance funding actions recorded."/>:<DataTable heads={['Time','Action','Actor','Role','Outcome','Reason','State change','Request']} >{data.audit.map((entry)=><tr key={entry.requestId}><td>{formatAdminDate(entry.occurredAt)}</td><td>{entry.action}</td><td>{entry.actor}</td><td>{entry.actorRole}</td><td>{entry.outcome}</td><td>{entry.reason}</td><td>{entry.beforeState??EMPTY_VALUE} → {entry.afterState??EMPTY_VALUE}</td><td>{entry.requestId}</td></tr>)}</DataTable>}</section>
    </>}</AsyncState>
  </>
}

interface UserRow{id:number;customer:string;username?:string|null;email:string|null;status:'active'|'blocked'|'deleted';telegramLinked:boolean;joinedAt:string;orderCount:number;withdrawalCount:number;pendingUsd:string;waitingFundingUsd:string;availableUsd:string;reservedUsd?:string;paidUsd?:string}
function UsersPage({canViewEmail}:{canViewEmail:boolean}){
  const [params,setParams]=useSearchParams()
  const urlSearch=params.get('search')??''
  const [search,setSearch]=useState(urlSearch)
  const debouncedSearch=useDebouncedValue(search,SEARCH_DEBOUNCE_MS)
  useEffect(()=>{if(debouncedSearch.trim()!==urlSearch)setParams(updateListQuery(params,'search',debouncedSearch))},[debouncedSearch,params,setParams,urlSearch])
  useEffect(()=>setSearch(urlSearch),[urlSearch])
  const state=useApi<PageResult<UserRow>>(buildAdminListPath('/api/admin/users',params,['search']))
  const telegram=useApi<{linkedCustomers:number;activeLinkedCustomers:number;closedLinkedCustomers:number}>('/api/admin/users/telegram-metrics')
  return <>
    <PageHeading title="Users" description="Customer accounts and USD cashback balances. Verified Google emails appear after the customer next signs in."/>
    {telegram.data&&<section className="status-panel block"><h2>Telegram users</h2><p>{telegram.data.linkedCustomers} linked customers · {telegram.data.activeLinkedCustomers} active · {telegram.data.closedLinkedCustomers} blocked</p></section>}
    <div className="toolbar"><input value={search} onChange={(event)=>setSearch(event.target.value)} placeholder={canViewEmail?'Customer ID, email, Telegram ID/username, or order ID':'Customer ID, Telegram ID/username, or order ID'}/></div>
    <AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<>
      <DataTable heads={['Customer',...(canViewEmail?['Email']:[]),'Status','Telegram','Joined','Parent claims','Pending (USD)','Waiting (USD)','Available (USD)','Withdrawals']}>
        {data.items.map((row)=><tr key={row.id}><td className="primary"><Link className="table-link" to={`/users/${row.id}`}>#{row.id} · {row.customer}<span className="cell-note">{row.username??'No username stored'}</span></Link></td>{canViewEmail&&<td>{row.email??'Not yet recorded'}</td>}<td>{row.status}</td><td>{row.telegramLinked?'Linked':'Not linked'}</td><td>{formatAdminDate(row.joinedAt)}</td><td>{row.orderCount}</td><td>{usd(row.pendingUsd)}</td><td>{usd(row.waitingFundingUsd)}</td><td>{usd(row.availableUsd)}</td><td>{row.withdrawalCount}</td></tr>)}
      </DataTable>
      <Pager {...data} setPage={(next)=>setParams(updateListQuery(params,'page',String(next)))}/>
    </>}</AsyncState>
  </>
}
interface CustomerOverview{
  id:number;customer:string;username:string|null;email:string|null;status:'active'|'blocked'|'deleted';telegramLinked:boolean;joinedAt:string;orderCount:number;providerOrderCount:number;cashbackCount:number;withdrawalCount:number;
  notificationCount:number;notificationPendingCount:number;notificationSendingCount:number;notificationSentCount:number;failedNotificationCount:number;activeConflictCount:number;
  balances:Array<{currency:string;state:string;itemCount:number;amount:string}>;
  warnings:Array<{message:string;itemCount:number}>
}
function UserDetailPage({canViewEmail,canDelete}:{canViewEmail:boolean;canDelete:boolean}){
  const {id=''}=useParams()
  const [stateLocally,setStateLocally]=useState<'active'|'blocked'|'deleted'|null>(null)
  useEffect(()=>setStateLocally(null),[id])
  const [params,setParams]=useSearchParams()
  const section=params.get('section')??'orders'
  const page=params.get('page')??'1'
  const state=useApi<CustomerOverview>(`/api/admin/users/${id}`)
  const rows=useApi<PageResult<Record<string,unknown>>>(`/api/admin/users/${id}/${section}?page=${page}&limit=25`)
  const sections=['orders','cashback','funding','withdrawals','notifications','reconciliation','timeline'] as const
  const headings:Record<string,string[]>={
    orders:['Order','Claim state','Provider states','Sub-order references','Provider records','Cashback items','USD cashback','Last synced'],
    cashback:['Item','State','Amount','Order','Sub-order','Funding','Withdrawal','Financial lock','Conflict','Updated'],
    funding:['Batch','State','Customer amount','Currency','Customer items','Created','Confirmed'],
    withdrawals:['Withdrawal','State','Amount','Cashback items','Allocations','Evidence records','Allocation history','Requested','Processing','Finalized'],
    notifications:['Notification','Type','Status','Attempts','Failure','Created','Last recorded attempt','Acknowledged'],
    reconciliation:['Conflict','Category','Order','Sub-order','Cashback state','Review','Detected','Last observed'],
    timeline:['When','Event','Reference','State','Amount','Currency'],
  }
  const columns:Record<string,string[]>={
    orders:['order_id','claim_status','provider_statuses','sub_order_ids','provider_order_count','cashback_count','cashback_usd','last_synced_at'],
    cashback:['id','state','amount','order_id','sub_order_id','funding_status','withdrawal_status','lock_level','has_conflict','updated_at'],
    funding:['id','status','amount','currency','customer_item_count','created_at','confirmed_at'],
    withdrawals:['id','status','amount','cashback_item_count','allocation_count','payout_evidence_count','allocation_summary','requested_at','processing_at','paid_at'],
    notifications:['id','event_type','status','attempt_count','failure_category','created_at','last_attempt_at','acknowledged_at'],
    reconciliation:['id','conflict_type','parent_order_id','sub_order_id','cashback_state','review_status','first_detected_at','last_observed_at'],
    timeline:['event_at','event_type','reference','status','amount','currency'],
  }
  const linkFor=(row:Record<string,unknown>)=>typeof row.href==='string'?String(row.href):
    section==='orders'||section==='cashback'?`/orders/${String(row.order_id??'')}`:
    section==='funding'?`/funding/${String(row.id??'')}`:
    section==='withdrawals'?`/withdrawals/${String(row.id??'')}`:
    section==='notifications'?`/notifications/${String(row.id??'')}`:
    section==='reconciliation'?`/financial-reconciliation/${String(row.id??'')}`:null
  return <>
    <Breadcrumb to="/users" label="Back to Users"/>
    <PageHeading title="Customer support" description="Customer lifecycle and financial records are read-only here. Owners may manage account access."/>
    <AsyncState state={state}>{(data)=><>
      <section className="detail-grid"><div><span>Account status</span><strong>{stateLocally??data.status}</strong></div>{canViewEmail&&<div><span>Verified Google email</span><strong>{stateLocally==='deleted'?'Removed on deletion':data.email??'Not yet recorded'}</strong></div>}<div><span>Telegram</span><strong>{data.telegramLinked?'Linked':'Not linked'}</strong></div></section>
      {canDelete&&<CustomerAccountActions key={data.id} id={data.id} state={stateLocally??data.status} onChanged={setStateLocally}/>}
      {stateLocally&&<p className="notice" role="status">Account status: {stateLocally}. Historical financial records were preserved.</p>}
      <section className="detail-grid"><div><span>Customer reference</span><strong>#{data.id} · {data.customer}</strong></div><div><span>Username</span><strong>{data.username??'Unavailable'}</strong></div><div><span>Account created</span><strong>{formatAdminDate(data.joinedAt)}</strong></div><div><span>Orders / provider records</span><strong>{data.orderCount} / {data.providerOrderCount}</strong></div><div><span>Cashback items</span><strong>{data.cashbackCount}</strong></div><div><span>Withdrawals</span><strong>{data.withdrawalCount}</strong></div><div><span>Notifications · pending/sending/sent/failed</span><strong>{data.notificationPendingCount}/{data.notificationSendingCount}/{data.notificationSentCount}/{data.failedNotificationCount} · {data.notificationCount} total</strong></div><div><span>Active financial conflicts</span><strong>{data.activeConflictCount}</strong></div></section>
      <section className="status-panel block customer-balance"><h2>Derived cashback balances</h2><p>Exact database totals by source currency; no currency conversion.</p>{data.balances.length===0?<InlineEmpty text="No cashback items."/>:<div className="detail-grid">{data.balances.map((balance)=><div key={`${balance.currency}:${balance.state}`}><span>{balance.currency} · {balance.state.replaceAll('_',' ')} · {balance.itemCount} items</span><strong>{balance.amount} {balance.currency}</strong></div>)}</div>}</section>
      {data.warnings.length>0&&<section className="notice error customer-warnings"><strong>Consistency warnings · advisory</strong>{data.warnings.map((warning)=><span key={warning.message}>{warning.message} ({warning.itemCount})</span>)}</section>}
      <nav className="tabs" aria-label="Customer history">{sections.map((key)=><button key={key} className={section===key?'active':''} onClick={()=>setParams({section:key,page:'1'})}>{key==='reconciliation'?'Reconciliation':key[0].toUpperCase()+key.slice(1)}</button>)}</nav>
      <AsyncState state={rows}>{(result)=>result.items.length===0?<Empty title={`No ${section} history`} description="No recorded rows exist for this section."/>:<>
        <DataTable heads={headings[section]??[]}>{result.items.map((row,index)=>{const href=linkFor(row);return <tr key={String(row.id??row.reference??index)}>{(columns[section]??[]).map((key)=>{let value=row[key];if(typeof value==='boolean')value=value?'Yes':'No';if(value===null||value===undefined||value==='')value='—';const text=String(value);const rendered=/_at$/.test(key)?formatAdminDate(text):text;const relationHref=key==='funding_status'&&row.funding_batch_id?`/funding/${String(row.funding_batch_id)}`:key==='withdrawal_status'&&row.withdrawal_id?`/withdrawals/${String(row.withdrawal_id)}`:null;return <td key={key}>{relationHref?<Link className="table-link" to={relationHref}>{text}</Link>:key==='id'||key==='order_id'||key==='reference'?href?<Link className="table-link" to={href}>{text}</Link>:text:rendered}</td>})}</tr>})}</DataTable>
        <Pager {...result} setPage={(next)=>setParams({section,page:String(next)})}/>
      </>}</AsyncState>
    </>}</AsyncState>
  </>
}

interface NotificationRow{id:number;eventType:string;status:string;attempts:number;lastAttemptAt:string|null;availableAt:string;lockedAt:string|null;sentAt:string|null;createdAt:string;failureCategory:string|null;lockState:string;staleLock:boolean;manualRetryUsed:boolean;retryEligible:boolean;retryReason:string;acknowledged:boolean;acknowledgedAt:string|null;acknowledgementEligible:boolean;acknowledgementReasonCode:string;unread:boolean}
interface NotificationMetrics{pending:number;sending:number;sent:number;failed:number;retryable:number;manualRetryUsed:number;acknowledged:number;staleLocks:number;sentLast24Hours:number;staleLockMinutes:number;automaticRetryCeiling:number}
function RetryNotificationButton({row}:{row:NotificationRow}){
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const keyRef=useRef<string | undefined>(undefined)
  if(!row.retryEligible) return null
  const retry=async()=>{
    const reason=window.prompt('Reason for retrying this notification (3-500 characters):')?.trim()
    if(!reason || reason.length<3 || reason.length>500) return
    if(!window.confirm('Retry notification #'+row.id+'? The recipient may receive another message.')) return
    if(!keyRef.current) keyRef.current=crypto.randomUUID()
    setBusy(true); setMessage('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      await adminPost('/api/admin/actions/notifications/'+row.id+'/retry',{idempotencyKey:keyRef.current,reason},csrf.csrfToken)
      setMessage('Retry scheduled'); window.location.reload()
    } catch(error) { setMessage(error instanceof Error ? error.message : 'Retry failed'); if(error instanceof AdminApiError && error.status===409) window.location.reload() } finally { setBusy(false) }
  }
  return <div className="action-cell"><button type="button" className="secondary-button" disabled={busy} onClick={retry}>{busy?'Submitting…':'Retry notification'}</button>{message&&<small>{message}</small>}</div>
}
function AcknowledgeNotificationButton({row}:{row:NotificationRow}){
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const keyRef=useRef<string | undefined>(undefined)
  if(!row.acknowledgementEligible) return null
  const acknowledge=async()=>{
    const reason=window.prompt('Reason for acknowledging this terminal notification failure (3-500 characters):')?.trim()
    if(!reason || reason.length<3 || reason.length>500) return
    if(!window.confirm('Acknowledge failed notification #'+row.id+'? This records the failure as reviewed, prevents further manual retry, and does not mark delivery as successful.')) return
    if(!keyRef.current) keyRef.current=crypto.randomUUID()
    setBusy(true); setMessage('')
    try {
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      await adminPost('/api/admin/actions/notifications/'+row.id+'/acknowledge',{idempotencyKey:keyRef.current,reason},csrf.csrfToken)
      setMessage('Failure acknowledged'); window.location.reload()
    } catch(error) { setMessage(error instanceof Error ? error.message : 'Acknowledgement failed'); if(error instanceof AdminApiError && error.status===409) window.location.reload() } finally { setBusy(false) }
  }
  return <div className="action-cell"><button type="button" className="secondary-button" disabled={busy} onClick={acknowledge}>{busy?'Submitting...':'Acknowledge failure'}</button>{message&&<small>{message}</small>}</div>
}
function NotificationsPage(){
  const location=useLocation()
  const [params,setParams]=useSearchParams()
  const urlSearch=params.get('search')??''
  const [search,setSearch]=useState(urlSearch)
  const debouncedSearch=useDebouncedValue(search,SEARCH_DEBOUNCE_MS)
  useEffect(()=>{if(debouncedSearch.trim()!==urlSearch)setParams(updateListQuery(params,'search',debouncedSearch))},[debouncedSearch,params,setParams,urlSearch])
  useEffect(()=>setSearch(urlSearch),[urlSearch])
  const metrics=useApi<NotificationMetrics>('/api/admin/notification-metrics')
  const state=useApi<PageResult<NotificationRow>>(buildAdminListPath('/api/admin/notifications',params,['search','status','retry','manualRetry','failureCategory','stale','acknowledgement','from','to']))
  const filter=(name:ListQueryKey,value:string)=>setParams(updateListQuery(params,name,value))
  return <>
    <PageHeading title="Notifications" description="Sanitized outbox delivery monitoring; payloads, destinations and raw provider errors are never exposed."/>
    <AsyncState state={metrics}>{(data)=><div className="metric-grid seven">
      {[["Pending",data.pending],["Sending",data.sending],["Sent",data.sent],["Failed",data.failed],["Retryable failed",data.retryable],["Manual retry used",data.manualRetryUsed],["Acknowledged failures",data.acknowledged],["Stale locks",data.staleLocks],["Sent in last 24h",data.sentLast24Hours]].map(([label,value])=><article className="metric-card" key={label}><span>{label}</span><strong>{value}</strong><small>Live read-only count</small></article>)}
    </div>}</AsyncState>
    <div className="toolbar notification-filters">
      <input value={search} onChange={(event)=>setSearch(event.target.value.replace(/\D/g,''))} placeholder="Notification ID" inputMode="numeric" aria-label="Search notification ID"/>
      <select value={params.get('status')??''} onChange={(event)=>filter('status',event.target.value)} aria-label="Filter notification status"><option value="">All statuses</option>{['pending','sending','sent','failed','manual_review','not_applicable'].map(value=><option key={value} value={value}>{adminStatus('notification',value).label}</option>)}</select>
      <select value={params.get('retry')??''} onChange={(event)=>filter('retry',event.target.value)} aria-label="Filter retry eligibility"><option value="">Any retry eligibility</option><option value="eligible">Manual retry available</option><option value="ineligible">Not retryable</option></select>
      <select value={params.get('manualRetry')??''} onChange={(event)=>filter('manualRetry',event.target.value)} aria-label="Filter manual retry usage"><option value="">Any manual retry usage</option><option value="used">Manual retry used</option><option value="unused">Manual retry unused</option></select>
      <select value={params.get('failureCategory')??''} onChange={(event)=>filter('failureCategory',event.target.value)} aria-label="Filter failure category"><option value="">Any failure category</option><option value="delivery_failed">Delivery failed</option><option value="unknown">Unknown failure</option></select>
      <select value={params.get('stale')??''} onChange={(event)=>filter('stale',event.target.value)} aria-label="Filter stale locks"><option value="">Any lock state</option><option value="true">Stale locks</option><option value="false">Not stale</option></select>
      <select value={params.get('acknowledgement')??''} onChange={(event)=>filter('acknowledgement',event.target.value)} aria-label="Filter acknowledgement"><option value="">Any acknowledgement</option><option value="acknowledged">Acknowledged</option><option value="unacknowledged">Unacknowledged</option></select>
      <label>From <input type="date" value={params.get('from')??''} onChange={(event)=>filter('from',event.target.value)}/></label>
      <label>To <input type="date" value={params.get('to')??''} onChange={(event)=>filter('to',event.target.value)}/></label>
    </div>
    <AsyncState state={state}>{(data)=>data.items.length===0?<Empty title="No notifications" description="No notifications match the current filters."/>:<>
      <DataTable heads={['ID','Event','Status','Delivery attempts','Last attempt','Failure','Lock','Manual retry','Acknowledgement','Action']}>
        {data.items.map((row)=><tr key={row.id} className={row.unread?'admin-unread-row':undefined}><td className="primary"><Link className="table-link" to={'/notifications/'+row.id} state={{from:location.pathname+location.search}}>{row.id}{row.unread&&<span className="cell-note">Unread</span>}</Link></td><td>{notificationEventLabel(row.eventType)}</td><td><Badge domain="notification" value={row.status}/></td><td>{row.attempts}</td><td>{formatAdminDate(row.lastAttemptAt)}</td><td>{row.failureCategory??EMPTY_VALUE}</td><td>{row.staleLock?'Stale':row.lockState==='active'?'Active':row.lockState==='unexpected_lock'?'Unexpected lock':'Not locked'}</td><td>{row.manualRetryUsed?'Used':row.retryEligible?'Available':'Not available'}</td><td>{row.acknowledged?'Acknowledged':row.acknowledgementEligible?'Available':'Not acknowledged'}</td><td><RetryNotificationButton row={row}/><AcknowledgeNotificationButton row={row}/></td></tr>)}
      </DataTable>
      <Pager {...data} setPage={(next)=>setParams(updateListQuery(params,'page',String(next)))}/>
    </>}</AsyncState>
  </>
}

interface NotificationDetail extends NotificationRow {
  acknowledgedBy:string|null
  acknowledgementActorRole:string|null
  acknowledgementReason:string|null
  deliveryAttempts:number
  automaticRetryCeiling:number
  automaticRetriesExhausted:boolean
  manualRetryUsed:boolean
  retryEligible:boolean
  retryReason:string
  lastAttemptAt:string|null
  lockState:string
  staleLockMinutes:number
}
interface NotificationAuditEntry { occurredAt:string;actor:string;actorRole:string;actionType:string;requestId:string;reason:string;outcome:string;beforeState:string|null;afterState:string|null;errorCategory:string|null;allocationId?:number|null }
const RETRY_REASON_LABELS:Record<string,string>={eligible:'Failed after the automatic retry ceiling; one manual retry is available.',pending:'Automatic delivery is still pending.',sending:'The worker is currently delivering this notification.',sent:'This notification was already sent.',automatic_retries_not_exhausted:'Automatic delivery attempts are not exhausted.',manual_retry_used:'The one manual retry has already been used.',acknowledged:'This terminal failure has been acknowledged.',retry_limit_exceeded:'The bounded retry limit has been reached.',unknown_state:'This state is not supported for manual retry.'}
const ACKNOWLEDGEMENT_REASON_LABELS:Record<string,string>={eligible:'The manual retry was used and the final delivery attempt failed.',already_acknowledged:'This failure has already been acknowledged.',pending:'Delivery is pending.',sending:'Delivery is in progress.',sent:'The notification was sent.',locked:'The notification is locked by the worker.',retry_path_not_exhausted:'The manual retry path is not exhausted.',unknown_state:'This state cannot be acknowledged.'}
function NotificationDetailPage(){
  const {id=''}=useParams()
  const detailState=useApi<NotificationDetail>('/api/admin/notifications/'+encodeURIComponent(id))
  const auditState=useApi<{items:NotificationAuditEntry[]}>('/api/admin/notifications/'+encodeURIComponent(id)+'/audit')
  const readRecorded=useRef<number|null>(null)
  useEffect(()=>{const detail=detailState.data;if(!detail?.unread||readRecorded.current===detail.id)return;readRecorded.current=detail.id;void adminGet<{csrfToken:string}>('/api/admin/csrf').then(csrf=>adminPost<{unreadCounts:{notifications:number;support:number}}>(`/api/admin/read-state/notifications/${detail.id}`,{},csrf.csrfToken)).then(result=>window.dispatchEvent(new CustomEvent('cashly:admin-unread',{detail:result.unreadCounts}))).catch(()=>{if(readRecorded.current===detail.id)readRecorded.current=null})},[detailState.data])
  return <>
    <Breadcrumb to="/notifications" label="Back to Notifications"/>
    <PageHeading title="Notification" description="Safe delivery diagnostics and admin action history. Payloads and destinations are never shown."/>
    <AsyncState state={detailState}>{(data)=><>
      <DetailGrid items={[
        ['Notification ID',String(data.id)],['Type',notificationEventLabel(data.eventType)],['Status',adminStatus('notification',data.status).label],['Created',formatAdminDate(data.createdAt)],['Available at',formatAdminDate(data.availableAt)],['Sent',formatAdminDate(data.sentAt)],
        ['Delivery attempts',String(data.deliveryAttempts)],['Automatic retry limit',String(data.automaticRetryCeiling)],['Automatic retries exhausted',data.automaticRetriesExhausted?'Yes':'No'],['Last observable attempt',formatAdminDate(data.lastAttemptAt)],
        ['Manual retry available',data.retryEligible?'Yes':'No'],['Manual retry already used',data.manualRetryUsed?'Yes':'No'],['Retry explanation',RETRY_REASON_LABELS[data.retryReason]??'Unknown'],
        ['Acknowledged',data.acknowledged?'Yes':'No'],['Acknowledged at',formatAdminDate(data.acknowledgedAt)],['Acknowledged by',data.acknowledgedBy??EMPTY_VALUE],['Acknowledgement role',data.acknowledgementActorRole??EMPTY_VALUE],['Acknowledgement reason',data.acknowledgementReason??EMPTY_VALUE],['Acknowledgement eligibility',ACKNOWLEDGEMENT_REASON_LABELS[data.acknowledgementReasonCode]??'Unknown'],
        ['Worker lock',data.lockState.replace('_',' ')],['Lock timestamp',formatAdminDate(data.lockedAt)],['Stale lock threshold',data.staleLockMinutes+' minutes'],['Failure category',data.failureCategory??'Unknown'],
      ]}/>
      <RetryNotificationButton row={{...data,attempts:data.deliveryAttempts}}/><AcknowledgeNotificationButton row={{...data,attempts:data.deliveryAttempts}}/>
    </>}</AsyncState>
    <section className="status-panel block"><h2>Admin notification action history</h2>
      <AsyncState state={auditState}>{(data)=>data.items.length===0?<Empty title="No admin action history" description="No retry or acknowledgement action has been recorded for this notification."/>:<DataTable heads={['Time','Action','Actor','Role','Outcome','Reason','Before','After','Reference']}>
        {data.items.map((entry)=><tr key={entry.requestId}><td>{formatAdminDate(entry.occurredAt)}</td><td>{entry.actionType}</td><td>{entry.actor}</td><td>{entry.actorRole}</td><td>{entry.outcome}</td><td>{entry.reason}</td><td>{entry.beforeState??EMPTY_VALUE}</td><td>{entry.afterState??EMPTY_VALUE}</td><td>{entry.requestId}</td></tr>)}
      </DataTable>}</AsyncState>
    </section>
  </>
}

function SettingsPage(){return <><PageHeading title="Settings" description="Typed business rules are versioned and future-effective; security and infrastructure controls remain deployment-managed."/><BusinessSettingsPanel/><WithdrawalMethodsPage/></>}

function DetailGrid({items}:{items:Array<[string,string]>}){return <section className="detail-grid">{items.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>}
function statusTone(domain:AdminStatusDomain,value:string):SemanticTone{
  const normalized=value.toLowerCase()
  if(domain==='claim'){
    if(normalized==='awaiting_order')return 'amber'
    if(normalized==='pending')return 'blue'
    if(['cancelled','expired_unverified'].includes(normalized))return 'red'
  }
  if(domain==='cashback'){
    if(normalized==='pending')return 'blue'
    if(normalized==='settled_waiting_withdrawal')return 'purple'
    if(['available','paid'].includes(normalized))return 'green'
    if(['cancelled','reversed'].includes(normalized))return 'red'
  }
  if(['paid','completed','healthy','valid','available','sent','confirmed','succeeded','enabled'].some(state=>normalized.includes(state)))return 'green'
  if(['failed','invalid','conflict','rejected','reversed','blocked','error'].some(state=>normalized.includes(state)))return 'red'
  if(['pending','processing','waiting','draft','requested','sending','review','stale'].some(state=>normalized.includes(state)))return 'amber'
  if(['disabled','superseded','cancelled','expired','voided','inactive'].some(state=>normalized.includes(state)))return 'gray'
  if(domain==='cashback')return 'pink'
  if(domain==='funding')return 'purple'
  return 'blue'
}
function Badge({domain,value}:{domain:AdminStatusDomain;value:string}){
  const presentation=adminStatus(domain,value)
  const className=presentation.known?value.replace(/[^a-z0-9]+/gi,'-').toLowerCase():'unknown'
  return <StatusBadge label={presentation.label} tone={presentation.known?statusTone(domain,value):'gray'} className={className}/>
}
function Empty({title='No results',description='No production records matched this view.'}:{title?:string;description?:string}={}){
  return <EmptyState title={title} description={description}/>
}
function InlineEmpty({text}:{text:string}){return <p className="inline-empty">{text}</p>}
function Breadcrumb({to,label}:{to:string;label:string}){return <nav className="breadcrumb" aria-label="Breadcrumb"><Link to={to}>{label}</Link></nav>}
function NotFoundPage(){return <><PageHeading title="Page not found" description="This admin route does not exist."/><Empty title="Page not found" description="Use the sidebar to return to an admin page."/></>}

export function AdminApp(){
  const [open,setOpen]=useState(false)
  const [collapsed,setCollapsed]=useState(()=>readSidebarPreference(browserSidebarStorage()))
  const location=useLocation()
   const identity=useApi<{identity:{email:string|null};roleLabel:string;roles:string[];capabilities:string[];unreadCounts:{notifications:number;support:number}}>('/api/admin/me')
   const [unreadCounts,setUnreadCounts]=useState({notifications:0,support:0})
  const menuButtonRef=useRef<HTMLButtonElement>(null)
  const sidebarRef=useRef<HTMLElement>(null)
   const canManageTeam=identity.data?.capabilities.includes('team_roles_manage')===true
   const canManagePromotions=identity.data?.capabilities.includes('promotions_manage')===true
   const canViewTreasury=identity.data?.capabilities.includes('business_analytics_view')===true
   const canViewReconciliation=identity.data?.capabilities.includes('financial_reconciliation_view')===true
   const canViewExceptions=identity.data?.capabilities.some(capability=>['exceptions_financial_view','exceptions_operations_view','exceptions_support_view'].includes(capability))===true
   const visibleNavigation=ADMIN_NAVIGATION_GROUPS.map(group=>({...group,items:group.items.filter(item=>(item.path!=='/team'||canManageTeam)&&(item.path!=='/home-promotions'||canManagePromotions)&&(item.path!=='/treasury'||canViewTreasury)&&(item.path!=='/financial-reconciliation'||canViewReconciliation)&&(item.path!=='/exceptions'||canViewExceptions))}))
   const navigation=visibleNavigation.flatMap(group=>group.items)
  const title=navigation.find((item)=>item.path==='/'?location.pathname==='/':location.pathname.startsWith(item.path))?.label??'Dashboard'
  useEffect(()=>writeSidebarPreference(collapsed,browserSidebarStorage()),[collapsed])
  useEffect(()=>{if(identity.data?.unreadCounts)setUnreadCounts(identity.data.unreadCounts)},[identity.data])
  useEffect(()=>{const update=(event:Event)=>setUnreadCounts((event as CustomEvent<{notifications:number;support:number}>).detail);window.addEventListener('cashly:admin-unread',update);return()=>window.removeEventListener('cashly:admin-unread',update)},[])
  useEffect(()=>setOpen(false),[location.pathname])
  useEffect(()=>{
    if(!open)return
    const previousOverflow=document.body.style.overflow
    document.body.style.overflow='hidden'
    const sidebar=sidebarRef.current
    const focusable=()=>Array.from(sidebar?.querySelectorAll<HTMLElement>('a[href],button:not([disabled])')??[])
    focusable()[0]?.focus()
    const handleKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        event.preventDefault();setOpen(false);menuButtonRef.current?.focus();return
      }
      if(event.key!=='Tab')return
      const elements=focusable();if(elements.length===0)return
      const first=elements[0];const last=elements[elements.length-1]
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
    }
    document.addEventListener('keydown',handleKeyDown)
    return()=>{document.body.style.overflow=previousOverflow;document.removeEventListener('keydown',handleKeyDown)}
  },[open])
  const roleLabel=identity.data?.roleLabel??(identity.loading?'Verifying access':'Restricted')
   if(identity.error instanceof AdminApiError&&identity.error.status===403)return <main className="admin-access-denied"><ErrorState title="Cashly Admin access denied" message="You are authenticated but are not authorized for Cashly Admin."/></main>
  return <div className={`app-shell ${collapsed?'sidebar-collapsed':''}`}>
    <button ref={menuButtonRef} className="mobile-menu" onClick={()=>setOpen(value=>!value)} aria-label={open?'Close navigation':'Open navigation'} aria-expanded={open} aria-controls="admin-sidebar"><AdminIcon name={open?'close':'menu'}/><span>{open?'Close':'Menu'}</span></button>
    <aside ref={sidebarRef} id="admin-sidebar" className={`sidebar ${open?'open':''}`} aria-label="Admin workspace">
      <div className="brand"><div className="brand-mark" aria-hidden="true">AC</div><div className="brand-copy"><strong>AliExpress Cashback</strong><span>Admin {MIDDLE_DOT} {roleLabel}</span></div><button className="sidebar-close" onClick={()=>{setOpen(false);menuButtonRef.current?.focus()}} aria-label="Close navigation"><AdminIcon name="close"/></button></div>
      <button className="sidebar-toggle" type="button" onClick={()=>setCollapsed(value=>!value)} aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} aria-pressed={collapsed} data-tooltip={collapsed?'Expand sidebar':'Collapse sidebar'}><AdminIcon name={collapsed?'expand':'collapse'}/><span>{collapsed?'Expand sidebar':'Collapse sidebar'}</span></button>
       <nav aria-label="Admin navigation">{visibleNavigation.map(group=><div className="nav-group" key={group.label}><span className="nav-group-label">{group.label}</span>{group.items.map(item=>{const unread=item.path==='/notifications'?unreadCounts.notifications:item.path==='/support'?unreadCounts.support:0,unreadKind=item.path==='/support'?'support ticket':'notification';return <NavLink key={item.path} to={item.path} end={item.path==='/' } onClick={()=>setOpen(false)} aria-label={item.label} data-tooltip={item.label}><span className="nav-icon"><AdminIcon name={item.icon}/></span><span className="nav-label">{item.label}</span>{unread>0&&<span className="admin-unread-badge" aria-label={`${unread} unread ${unreadKind}${unread===1?'':'s'}`}>{unread>9?'9+':unread}</span>}</NavLink>})}</div>)}</nav>
      <div className="sidebar-footer" tabIndex={0} aria-label={`Access protected. Current role: ${roleLabel}`} data-tooltip={`Access protected · ${roleLabel}`}><span className="role-icon"><AdminIcon name="shield"/></span><div className="sidebar-footer-copy"><span><i className="dot"/>Access protected</span><strong>{roleLabel}</strong></div></div>
    </aside>
    {open&&<button className="scrim" onClick={()=>{setOpen(false);menuButtonRef.current?.focus()}} aria-label="Close navigation"/>}
    <main className="content"><div className="topbar"><span>{title}</span><span className="identity">{identity.data?.identity.email?`Signed in as ${identity.data.identity.email}`:'Authenticated admin'}</span></div><Routes>
      <Route path="/" element={identity.loading ? <LoadingState/> : canViewTreasury ? <ExecutiveDashboardPage/> : <Dashboard/>}/>
      <Route path="/home-promotions/:campaignId/preview/deals" element={identity.loading?<LoadingState/>:canManagePromotions&&identity.data?.roles.includes('owner')?<HomePromotionPreviewPage deals/>:<NotFoundPage/>}/>
      <Route path="/home-promotions/:campaignId/preview" element={identity.loading?<LoadingState/>:canManagePromotions&&identity.data?.roles.includes('owner')?<HomePromotionPreviewPage/>:<NotFoundPage/>}/>
      <Route path="/home-promotions" element={identity.loading?<LoadingState/>:canManagePromotions?<HomePromotionsPage/>:<NotFoundPage/>}/>
      <Route path="/operations" element={<OperationsPage/>}/><Route path="/exceptions" element={<ExceptionsPage/>}/><Route path="/orders" element={<OrdersPage/>}/><Route path="/orders/:orderId" element={<OrderDetailPage/>}/><Route path="/financial-reconciliation" element={<FinancialReconciliationPage/>}/><Route path="/financial-reconciliation/:id" element={<FinancialReconciliationDetailPage/>}/><Route path="/withdrawals" element={<WithdrawalsPage/>}/><Route path="/withdrawals/:id" element={<WithdrawalDetailPage/>}/><Route path="/funding" element={<FundingPage/>}/><Route path="/funding/:id" element={<FundingDetailPage/>}/><Route path="/users" element={<UsersPage canViewEmail={identity.data?.capabilities.includes('customer_pii_view')===true}/>}/><Route path="/users/:id" element={<UserDetailPage canViewEmail={identity.data?.capabilities.includes('customer_pii_view')===true} canDelete={identity.data?.capabilities.includes('customer_delete')===true}/>}/><Route path="/team" element={<TeamRolesPage/>}/><Route path="/support" element={<SupportInboxPage/>}/><Route path="/support/:reference" element={<SupportConversationPage/>}/><Route path="/notifications" element={<NotificationsPage/>}/><Route path="/notifications/:id" element={<NotificationDetailPage/>}/><Route path="/analytics" element={<AnalyticsPage/>}/><Route path="/treasury" element={<TreasuryPage/>}/><Route path="/settings" element={<SettingsPage/>}/><Route path="*" element={<NotFoundPage/>}/>
    </Routes></main>
  </div>
}
