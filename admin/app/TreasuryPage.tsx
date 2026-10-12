import { useEffect, useMemo, useState } from 'react'
import { adminGet } from './api'

export interface TreasurySnapshot {
  currency:string;estimatedAliExpressCommission:string;estimatedCustomerCashback:string;estimatedCashlyGrossShare:string
  settledWaitingFunding:string;availableLiability:string;reservedLiability:string
  fundedPayableLiability:string;totalEarnedOutstandingLiability:string;paidHistorical:string
  pendingItemCount:number;settledWaitingCount:number;availableItemCount:number;reservedItemCount:number;activeWithdrawalCount:number
}
interface TreasuryFlow {currency:string;authoritativeSettlements:string;fundingConfirmed:string;finalizedCustomerPayouts:string;grossProviderCommission:string;customerCashbackCost:string;cashlyGrossShare:string}
interface TreasuryData {
  period:{preset:string;start:string;end:string};currencyFilter:string|null;snapshot:TreasurySnapshot[];periodFlows:TreasuryFlow[]
  invariants:Record<string,number>&{total:number}
  operations:{oldestWaitingFunding:string|null;activeWithdrawalCount:number;activeReservedAmountUsd:string;paidLegsAwaitingParent:number;failedEffectiveAllocations:number;reconciliationConflicts:number}
  accountingBasis:{currentSnapshot:true;historicalAsOf:false;realizedCashAvailable:false;moneyRepresentation:'decimal_string'}
}

export function formatTreasuryMoney(value:string,currency:string):string{
  const match=value.match(/^(-?)(\d+)(?:\.(\d+))?$/)
  if(!match)return `${currency} —`
  const grouped=match[2].replace(/\B(?=(\d{3})+(?!\d))/g,',')
  const fraction=(match[3]??'').replace(/0+$/,'')
  return `${currency} ${match[1]}${grouped}.${(fraction||'00').padEnd(2,'0')}`
}

function MoneyCard({label,value,currency,note,tone='blue'}:{label:string;value:string;currency:string;note:string;tone?:string}){
  return <article className={`treasury-card tone-${tone}`}><span>{label}</span><strong>{formatTreasuryMoney(value,currency)}</strong><small>{note}</small></article>
}

export function CurrencyTreasurySection({row}:{row:TreasurySnapshot}){
  return <section className="treasury-currency" aria-label={`${row.currency} current treasury position`}><header><div><span>Current position</span><h2>{row.currency}</h2></div><p>Live lifecycle snapshot. Period filters do not change these balances.</p></header><div className="treasury-card-grid">
    <MoneyCard label="Available to customers" value={row.availableLiability} currency={row.currency} note={`${row.availableItemCount} withdrawable items`} tone="green"/>
    <MoneyCard label="Reserved for withdrawals" value={row.reservedLiability} currency={row.currency} note={`${row.reservedItemCount} items; partial legs remain reserved`} tone="amber"/>
    <MoneyCard label="Funded / payable liability" value={row.fundedPayableLiability} currency={row.currency} note="Available plus reserved" tone="pink"/>
    <MoneyCard label="Settled, waiting for funding" value={row.settledWaitingFunding} currency={row.currency} note={`${row.settledWaitingCount} earned items`} tone="purple"/>
    <MoneyCard label="Total earned outstanding" value={row.totalEarnedOutstandingLiability} currency={row.currency} note="Settled-unfunded plus available plus reserved" tone="red"/>
    <MoneyCard label="Estimated AliExpress Commission" value={row.estimatedAliExpressCommission} currency={row.currency} note={`${row.pendingItemCount} eligible pending items · estimate only`} tone="cyan"/>
    <MoneyCard label="Estimated Customer Cashback — Not yet owed" value={row.estimatedCustomerCashback} currency={row.currency} note="Uses each item's snapshotted customer share · estimate only" tone="gray"/>
    <MoneyCard label="Estimated Cashly Gross Share" value={row.estimatedCashlyGrossShare} currency={row.currency} note="Estimated provider commission minus estimated customer cashback · not profit" tone="blue"/>
  </div></section>
}

function PeriodSection({row}:{row:TreasuryFlow}){
  return <section className="treasury-period" aria-label={`${row.currency} period treasury flows`}><h3>{row.currency} period flows</h3><div className="treasury-flow-grid">
    <MoneyCard label="Finalized paid to customers" value={row.finalizedCustomerPayouts} currency={row.currency} note="Finalized parent withdrawals" tone="green"/>
    <MoneyCard label="Gross provider commission" value={row.grossProviderCommission} currency={row.currency} note="Stored authoritative settlement snapshots" tone="purple"/>
    <MoneyCard label="Customer cashback share" value={row.customerCashbackCost} currency={row.currency} note="Historical per-item share snapshots" tone="pink"/>
    <MoneyCard label="Cashly gross share" value={row.cashlyGrossShare} currency={row.currency} note="Gross margin — not profit or cash on hand" tone="blue"/>
    <MoneyCard label="Funding confirmed" value={row.fundingConfirmed} currency={row.currency} note="Operator-confirmed funded cashback" tone="cyan"/>
  </div></section>
}

export function TreasuryPage(){
  const [preset,setPreset]=useState('30d'),[currency,setCurrency]=useState(''),[data,setData]=useState<TreasuryData|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
  const query=useMemo(()=>{const value=new URLSearchParams({preset});if(currency)value.set('currency',currency);return value.toString()},[preset,currency])
  useEffect(()=>{let active=true;setLoading(true);adminGet<TreasuryData>(`/api/admin/treasury?${query}`).then(value=>{if(active){setData(value);setError('')}}).catch((caught:Error)=>active&&setError(caught.message)).finally(()=>active&&setLoading(false));return()=>{active=false}},[query])
  const currencies=data?.snapshot.map(row=>row.currency)??[]
  return <div className="treasury-page"><header className="treasury-hero"><div><span>Treasury control room · exact decimals</span><h1>Treasury &amp; Liabilities</h1><p>Customer obligations and authoritative settled economics. Cashly does not record an authoritative bank or wallet cash balance.</p></div><div className="treasury-basis"><strong>Current snapshot</strong><span>Per currency · no FX conversion</span></div></header>
    <div className="treasury-controls"><label>Reporting period<select value={preset} onChange={event=>setPreset(event.target.value)}><option value="today">Today</option><option value="7d">7 days</option><option value="30d">30 days</option><option value="this_month">This month</option><option value="last_month">Last month</option><option value="this_year">This year</option><option value="all_time">All time</option></select></label><label>Currency<select value={currency} onChange={event=>setCurrency(event.target.value)}><option value="">All currencies</option>{currencies.map(code=><option value={code} key={code}>{code}</option>)}</select></label><p>Filters apply to flows only. Current liability remains a live snapshot.</p></div>
    {loading&&!data?<div className="treasury-state">Reading exact treasury aggregates…</div>:error?<div className="treasury-state error">Treasury data is unavailable: {error}</div>:data&&<>
      {data.snapshot.map(row=><CurrencyTreasurySection row={row} key={row.currency}/>)}
      <section className="treasury-history"><header><span>Selected period</span><h2>Authoritative economics and flows</h2><p>{data.period.start.slice(0,10)} → {data.period.end.slice(0,10)} UTC</p></header>{data.periodFlows.map(row=><PeriodSection row={row} key={row.currency}/>)}</section>
      <section className="treasury-operations"><header><span>Operational review</span><h2>Treasury health</h2></header><div className="treasury-operation-grid">
        <article><span>Oldest waiting funding</span><strong>{data.operations.oldestWaitingFunding?new Date(data.operations.oldestWaitingFunding).toLocaleString():'None'}</strong></article>
        <article><span>Active withdrawals</span><strong>{data.operations.activeWithdrawalCount}</strong><small>{formatTreasuryMoney(data.operations.activeReservedAmountUsd,'USD')} reserved</small></article>
        <article><span>Paid legs awaiting parent finalization</span><strong>{data.operations.paidLegsAwaitingParent}</strong></article>
        <article><span>Failed payout allocations</span><strong>{data.operations.failedEffectiveAllocations}</strong></article>
        <article><span>Reconciliation issues</span><strong>{data.operations.reconciliationConflicts}</strong></article>
        <article className={data.invariants.total?'warning':'healthy'}><span>Treasury invariant violations</span><strong>{data.invariants.total}</strong><small>Aggregate checks only; no customer details</small></article>
      </div><details><summary>Invariant check counts</summary><dl>{Object.entries(data.invariants).filter(([key])=>key!=='total').map(([key,value])=><div key={key}><dt>{key.replace(/[A-Z]/g,letter=>` ${letter.toLowerCase()}`)}</dt><dd>{value}</dd></div>)}</dl></details></section>
    </>}
  </div>
}
