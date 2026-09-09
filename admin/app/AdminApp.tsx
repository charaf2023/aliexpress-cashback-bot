import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { adminGet, AdminApiError, type PageResult } from './api'

const navigation = [
  { path: '/', label: 'Dashboard', icon: 'D' }, { path: '/orders', label: 'Orders', icon: 'O' },
  { path: '/withdrawals', label: 'Withdrawals', icon: 'W' }, { path: '/funding', label: 'Funding', icon: 'F' },
  { path: '/users', label: 'Users', icon: 'U' }, { path: '/notifications', label: 'Notifications', icon: 'N' },
  { path: '/analytics', label: 'Analytics', icon: 'A' }, { path: '/settings', label: 'Settings', icon: 'S' },
]

function useApi<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true })
  useEffect(() => {
    let active = true
    setState({ loading: true })
    adminGet<T>(path).then((data) => active && setState({ data, loading: false })).catch((error: Error) => active && setState({ error, loading: false }))
    return () => { active = false }
  }, [path])
  return state
}

export function formatAdminUsd(value: string | null | undefined) {
  if (!value) return '$0.00'
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) return '—'
  const fraction = match[2] ?? ''
  let cents = BigInt(match[1]) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))
  if ((fraction[2] ?? '0') >= '5') cents += 1n
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

const usd = formatAdminUsd

function date(value: string | null | undefined) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function PageHeading({ title, description }: { title: string; description: string }) {
  return <header className="page-heading"><div><span className="eyebrow">Read-only admin</span><h1>{title}</h1><p>{description}</p></div><span className="secure-pill">Access protected</span></header>
}

function AsyncState<T>({ state, children }: { state: ReturnType<typeof useApi<T>>; children: (data: T) => ReactNode }) {
  if (state.loading) return <section className="empty-panel"><div className="spinner" /><h2>Loading</h2><p>Reading current production data.</p></section>
  if (state.error) return <section className="empty-panel error"><h2>{state.error instanceof AdminApiError && state.error.status === 403 ? 'Authorization required' : 'Data unavailable'}</h2><p>{state.error.message}</p></section>
  return <>{children(state.data as T)}</>
}

interface DashboardMetrics { customers:number; parentOrders:number; pendingUsd:string; waitingFundingUsd:string; availableUsd:string; activeWithdrawals:number; notificationQueue:number }
function Dashboard() {
  const state = useApi<DashboardMetrics>('/api/admin/dashboard')
  return <><PageHeading title="Dashboard" description="Current customer cashback operations." /><AsyncState state={state}>{(data) => <>
    <div className="metric-grid seven">
      {[['Total Customers',String(data.customers)],['Cashback Orders',String(data.parentOrders)],['Pending Cashback',usd(data.pendingUsd)],['Waiting Funding',usd(data.waitingFundingUsd)],['Available Cashback',usd(data.availableUsd)],['Active Withdrawals',String(data.activeWithdrawals)],['Notification Queue',String(data.notificationQueue)]].map(([label,value]) => <article className="metric-card" key={label}><span>{label}</span><strong>{value}</strong><small>Live read-only metric</small></article>)}
    </div><section className="notice success"><strong>Read-only connection active</strong><span>Mutation controls are intentionally unavailable in this phase.</span></section>
  </>}</AsyncState></>
}

function Pager({ page, total, limit, setPage }: { page:number; total:number; limit:number; setPage:(page:number)=>void }) {
  const pages = Math.max(1, Math.ceil(total / limit))
  return <div className="pager"><span>Page {page} of {pages} · {total} records</span><div><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div></div>
}

function DataTable({ heads, children }: { heads:string[]; children:ReactNode }) {
  return <div className="table-shell"><table><thead><tr>{heads.map((head) => <th key={head}>{head}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}

interface OrderRow { orderId:string; customer:string; submittedAt:string; status:string; itemCount:number; pendingUsd:string; waitingFundingUsd:string; availableUsd:string; paidUsd:string }
function OrdersPage() {
  const [page,setPage]=useState(1); const [search,setSearch]=useState(''); const navigate=useNavigate()
  const state=useApi<PageResult<OrderRow>>(`/api/admin/orders?page=${page}&limit=25&search=${encodeURIComponent(search)}`)
  return <><PageHeading title="Orders" description="Parent cashback claims and customer USD state totals." /><div className="toolbar"><input value={search} onChange={(event)=>{setSearch(event.target.value);setPage(1)}} placeholder="Search parent Order ID" /></div><AsyncState state={state}>{(data)=>data.items.length===0?<Empty />:<><DataTable heads={['Order','Customer','Submitted','Status','Items','Pending','Waiting','Available','Paid']}>{data.items.map((row)=><tr key={row.orderId} onClick={()=>navigate(`/orders/${row.orderId}`)}><td className="primary">{row.orderId}</td><td>{row.customer}</td><td>{date(row.submittedAt)}</td><td><Badge value={row.status}/></td><td>{row.itemCount}</td><td>{usd(row.pendingUsd)}</td><td>{usd(row.waitingFundingUsd)}</td><td>{usd(row.availableUsd)}</td><td>{usd(row.paidUsd)}</td></tr>)}</DataTable><Pager {...data} setPage={setPage}/></>}</AsyncState></>
}

interface OrderDetail { orderId:string; customer:string; status:string; submittedAt:string; updatedAt:string; items:Array<{number:number;state:string;amountUsd:string|null;sourceCurrency:string|null;aliExpressStatus:string|null}> }
function OrderDetailPage(){const {orderId=''}=useParams();const state=useApi<OrderDetail>(`/api/admin/orders/${encodeURIComponent(orderId)}`);return <><PageHeading title="Order detail" description="Read-only parent claim and cashback item states."/><AsyncState state={state}>{(data)=><><DetailGrid items={[['Parent Order ID',data.orderId],['Customer',data.customer],['Claim status',data.status],['Submitted',date(data.submittedAt)],['Updated',date(data.updatedAt)],['Items',String(data.items.length)]]}/><DataTable heads={['Item','Cashback state','Customer amount','Currency','AliExpress status']}>{data.items.map((item)=><tr key={item.number}><td>{item.number}</td><td><Badge value={item.state}/></td><td>{item.amountUsd?usd(item.amountUsd):'Not known'}</td><td>{item.sourceCurrency??'—'}</td><td>{item.aliExpressStatus??'—'}</td></tr>)}</DataTable></>}</AsyncState></>}

interface WithdrawalRow { id:number;amountUsd:string;method:string;status:string;requestedAt:string;updatedAt:string;customer:string;destination:string;network:string|null;operator:string|null;itemCount:number }
function WithdrawalsPage(){const [page,setPage]=useState(1);const navigate=useNavigate();const state=useApi<PageResult<WithdrawalRow>>(`/api/admin/withdrawals?page=${page}&limit=25`);return <><PageHeading title="Withdrawals" description="Read-only customer withdrawal history; destinations remain masked."/><AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<><DataTable heads={['Request','Amount','Method','Status','Requested','Updated','Customer','Destination']}>{data.items.map((row)=><tr key={row.id} onClick={()=>navigate(`/withdrawals/${row.id}`)}><td className="primary">#{row.id}</td><td>{usd(row.amountUsd)}</td><td>{method(row.method)}</td><td><Badge value={row.status}/></td><td>{date(row.requestedAt)}</td><td>{date(row.updatedAt)}</td><td>{row.customer}</td><td>{row.destination}</td></tr>)}</DataTable><Pager {...data} setPage={setPage}/></>}</AsyncState></>}
function WithdrawalDetailPage(){const {id=''}=useParams();const state=useApi<WithdrawalRow>(`/api/admin/withdrawals/${id}`);return <><PageHeading title="Withdrawal detail" description="Operational read-only detail with masked destination."/><AsyncState state={state}>{(data)=><DetailGrid items={[['Request',`#${data.id}`],['Amount',usd(data.amountUsd)],['Method',method(data.method)],['Status',data.status],['Customer',data.customer],['Destination',data.destination],['Network / operator',data.network??data.operator??'—'],['Requested',date(data.requestedAt)],['Updated',date(data.updatedAt)],['Cashback items',String(data.itemCount)]]}/>}</AsyncState></>}

interface FundingRow{id:number;status:string;currency:string;fundedCashbackTotal:string|null;itemCount:number;createdAt:string;confirmedAt:string|null;receivedAt:string|null}
function FundingPage(){const [page,setPage]=useState(1);const state=useApi<PageResult<FundingRow>>(`/api/admin/funding?page=${page}&limit=25`);return <><PageHeading title="Funding" description="Funding batches are visible but cannot be changed."/><AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<><DataTable heads={['Batch','Created','Status','Currency','Customer cashback','Items','Received','Confirmed']}>{data.items.map((row)=><tr key={row.id}><td className="primary">#{row.id}</td><td>{date(row.createdAt)}</td><td><Badge value={row.status}/></td><td>{row.currency}</td><td>{row.fundedCashbackTotal?(row.currency==='USD'?usd(row.fundedCashbackTotal):`${row.fundedCashbackTotal} ${row.currency}`):'—'}</td><td>{row.itemCount}</td><td>{date(row.receivedAt)}</td><td>{date(row.confirmedAt)}</td></tr>)}</DataTable><Pager {...data} setPage={setPage}/></>}</AsyncState></>}

interface UserRow{id:number;customer:string;joinedAt:string;orderCount:number;withdrawalCount:number;pendingUsd:string;waitingFundingUsd:string;availableUsd:string;reservedUsd?:string;paidUsd?:string}
function UsersPage(){const [page,setPage]=useState(1);const [search,setSearch]=useState('');const navigate=useNavigate();const state=useApi<PageResult<UserRow>>(`/api/admin/users?page=${page}&limit=25&search=${encodeURIComponent(search)}`);return <><PageHeading title="Users" description="Masked customer accounts and USD cashback balances."/><div className="toolbar"><input value={search} onChange={(event)=>{setSearch(event.target.value);setPage(1)}} placeholder="Search customer identifier"/></div><AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<><DataTable heads={['Customer','Joined','Orders','Pending','Waiting','Available','Withdrawals']}>{data.items.map((row)=><tr key={row.id} onClick={()=>navigate(`/users/${row.id}`)}><td className="primary">{row.customer}</td><td>{date(row.joinedAt)}</td><td>{row.orderCount}</td><td>{usd(row.pendingUsd)}</td><td>{usd(row.waitingFundingUsd)}</td><td>{usd(row.availableUsd)}</td><td>{row.withdrawalCount}</td></tr>)}</DataTable><Pager {...data} setPage={setPage}/></>}</AsyncState></>}
function UserDetailPage(){const {id=''}=useParams();const state=useApi<UserRow>(`/api/admin/users/${id}`);return <><PageHeading title="User detail" description="Read-only customer account and balance summary."/><AsyncState state={state}>{(data)=><DetailGrid items={[['Customer',data.customer],['Joined',date(data.joinedAt)],['Orders',String(data.orderCount)],['Withdrawals',String(data.withdrawalCount)],['Pending',usd(data.pendingUsd)],['Waiting funding',usd(data.waitingFundingUsd)],['Available',usd(data.availableUsd)],['Withdrawal in progress',usd(data.reservedUsd)],['Paid',usd(data.paidUsd)]]}/>}</AsyncState></>}

interface NotificationRow{id:number;eventType:string;status:string;attempts:number;availableAt:string;sentAt:string|null;createdAt:string}
function NotificationsPage(){const [page,setPage]=useState(1);const state=useApi<PageResult<NotificationRow>>(`/api/admin/notifications?page=${page}&limit=25`);return <><PageHeading title="Notifications" description="Sanitized outbox delivery status; payloads are not exposed."/><AsyncState state={state}>{(data)=>data.items.length===0?<Empty/>:<><DataTable heads={['Event','Status','Attempts','Created','Available','Sent']}>{data.items.map((row)=><tr key={row.id}><td className="primary">{row.eventType}</td><td><Badge value={row.status}/></td><td>{row.attempts}</td><td>{date(row.createdAt)}</td><td>{date(row.availableAt)}</td><td>{date(row.sentAt)}</td></tr>)}</DataTable><Pager {...data} setPage={setPage}/></>}</AsyncState></>}

interface AnalyticsData{customers:number;parentOrders:number;cashbackByState:Array<{state:string;count:number;amountUsd:string}>;withdrawalsByState:Array<{status:string;count:number;amountUsd:string}>}
function AnalyticsPage(){const state=useApi<AnalyticsData>('/api/admin/analytics');return <><PageHeading title="Analytics" description="Basic operational totals without profitability assumptions."/><AsyncState state={state}>{(data)=><div className="analytics-grid"><section className="status-panel block"><h2>Cashback by state</h2>{data.cashbackByState.map((row)=><div className="summary-row" key={row.state}><span><Badge value={row.state}/> · {row.count}</span><strong>{usd(row.amountUsd)}</strong></div>)}</section><section className="status-panel block"><h2>Withdrawals by state</h2>{data.withdrawalsByState.map((row)=><div className="summary-row" key={row.status}><span><Badge value={row.status}/> · {row.count}</span><strong>{usd(row.amountUsd)}</strong></div>)}</section></div>}</AsyncState></>}

interface SettingsData{targetMarket:string;customerCashbackSharePercent:string;minimumWithdrawalUsd:string;mode:string}
function SettingsPage(){const state=useApi<SettingsData>('/api/admin/settings');return <><PageHeading title="Settings" description="Informational configuration; editing is disabled."/><AsyncState state={state}>{(data)=><DetailGrid items={[['Target market',data.targetMarket],['Customer cashback share',`${data.customerCashbackSharePercent}%`],['Minimum withdrawal',usd(data.minimumWithdrawalUsd)],['Admin mode','Read only']]}/>}</AsyncState></>}

function DetailGrid({items}:{items:Array<[string,string]>}){return <section className="detail-grid">{items.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>}
function Badge({value}:{value:string}){return <span className={`badge ${value.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}`}>{value.replaceAll('_',' ')}</span>}
function Empty(){return <section className="empty-panel"><h2>No results</h2><p>No production records matched this view.</p></section>}
function method(value:string){return value==='usdt_wallet'?'USDT Wallet':value==='mobile_topup'?'Mobile Top-up':value}

export function AdminApp(){
  const [open,setOpen]=useState(false);const location=useLocation();const identity=useApi<{identity:{email:string|null}}>('/api/admin/me')
  const title=navigation.find((item)=>item.path==='/'?location.pathname==='/':location.pathname.startsWith(item.path))?.label??'Dashboard'
  return <div className="app-shell"><button className="mobile-menu" onClick={()=>setOpen((value)=>!value)} aria-label="Toggle navigation">Menu</button><aside className={`sidebar ${open?'open':''}`}><div className="brand"><div className="brand-mark">AC</div><div><strong>AliExpress Cashback</strong><span>Admin · Read only</span></div></div><nav aria-label="Admin navigation">{navigation.map((item)=><NavLink key={item.path} to={item.path} end={item.path==='/' } onClick={()=>setOpen(false)}><span className="nav-icon">{item.icon}</span>{item.label}</NavLink>)}</nav><div className="sidebar-footer"><span className="dot"/>Access-protected workspace<div>No mutation controls enabled</div></div></aside>{open&&<button className="scrim" onClick={()=>setOpen(false)} aria-label="Close navigation"/>}<main className="content"><div className="topbar"><span>{title}</span><span className="identity">{identity.data?.identity.email?`Signed in as ${identity.data.identity.email}`:'Authenticated admin'}</span></div><Routes><Route path="/" element={<Dashboard/>}/><Route path="/orders" element={<OrdersPage/>}/><Route path="/orders/:orderId" element={<OrderDetailPage/>}/><Route path="/withdrawals" element={<WithdrawalsPage/>}/><Route path="/withdrawals/:id" element={<WithdrawalDetailPage/>}/><Route path="/funding" element={<FundingPage/>}/><Route path="/users" element={<UsersPage/>}/><Route path="/users/:id" element={<UserDetailPage/>}/><Route path="/notifications" element={<NotificationsPage/>}/><Route path="/analytics" element={<AnalyticsPage/>}/><Route path="/settings" element={<SettingsPage/>}/><Route path="*" element={<Dashboard/>}/></Routes></main></div>
}
