import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { adminGet } from './api'

type ExceptionItem={id:string;category:string;findingCode:string;severity:'urgent'|'attention'|'info';entityType:string;maskedReference:string;currentState:string;stuckSince:string;lastActivityAt:string|null;ageSeconds:number;assignedDomain:string;recommendedAction:string;destinationPath:string;currency:string|null;amount:string|null;sourceSystem:string;relatedReconciliationFindingId:string|null}
type ExceptionPage={generatedAt:string;summary:{urgent:number;needsAttention:number;oldestUnresolvedAt:string|null;customerMoneyBlocking:number;supportOverdue:number};items:ExceptionItem[];page:number;limit:number;total:number;boundedSourceLimit:number}

const label=(value:string)=>value.replaceAll('_',' ').replace(/^./,letter=>letter.toUpperCase())
const date=(value:string|null)=>value?new Date(value).toLocaleString():'—'
export function formatExceptionAge(seconds:number):string {
  if(seconds<3_600)return `${Math.floor(seconds/60)}m`
  if(seconds<86_400)return `${Math.floor(seconds/3_600)}h`
  return `${Math.floor(seconds/86_400)}d ${Math.floor((seconds%86_400)/3_600)}h`
}
export function formatExceptionAmount(value:string|null,currency:string|null):string {
  if(value===null)return '—'
  return currency?`${value} ${currency}`:value
}

const categories=['orders','funding','withdrawals','payout_allocations','reconciliation','support','notifications','system_jobs']
const entities=['claim','parent_order','cashback_item','funding_batch','withdrawal','payout_allocation','reconciliation_finding','support_ticket','notification','scheduled_job']

export function ExceptionsPage(){
  const [params,setParams]=useSearchParams(),[data,setData]=useState<ExceptionPage|null>(null),[selected,setSelected]=useState<ExceptionItem|null>(null),[error,setError]=useState('')
  useEffect(()=>{let active=true;const query=new URLSearchParams({page:params.get('page')||'1',limit:'25'});for(const key of ['severity','category','age','entityType','assignedDomain','currency']){const value=params.get(key);if(value)query.set(key,value)}
    adminGet<ExceptionPage>(`/api/admin/exceptions?${query}`).then(value=>{if(active){setData(value);setError('');setSelected(current=>current&&value.items.find(item=>item.id===current.id)||null)}}).catch(()=>active&&setError('The live exception queue is temporarily unavailable.'));return()=>{active=false}},[params])
  const update=(key:string,value:string)=>{const next=new URLSearchParams(params);value?next.set(key,value):next.delete(key);if(key!=='page')next.delete('page');setParams(next)}
  return <div className="exceptions-page"><header className="page-heading"><div><h1>Exceptions / Needs Attention</h1><p>Live operational states that are valid but not progressing. Items clear automatically when their authoritative state advances.</p></div><span className="read-only-badge">Read-only routing inbox</span></header>
    <section className="metric-grid" aria-label="Exception summary">
      <article className="metric-card exception-urgent"><span>Urgent</span><strong>{data?.summary.urgent??'—'}</strong></article>
      <article className="metric-card exception-attention"><span>Needs Attention</span><strong>{data?.summary.needsAttention??'—'}</strong></article>
      <article className="metric-card"><span>Oldest Unresolved</span><strong>{date(data?.summary.oldestUnresolvedAt??null)}</strong></article>
      <article className="metric-card"><span>Customer Money Blocking</span><strong>{data?.summary.customerMoneyBlocking??'—'}</strong></article>
      <article className="metric-card"><span>Support Overdue</span><strong>{data?.summary.supportOverdue??'—'}</strong></article>
    </section>
    <div className="toolbar exceptions-filters">
      <select aria-label="Filter by severity" value={params.get('severity')||''} onChange={event=>update('severity',event.target.value)}><option value="">All severities</option>{['urgent','attention','info'].map(value=><option key={value}>{value}</option>)}</select>
      <select aria-label="Filter by category" value={params.get('category')||''} onChange={event=>update('category',event.target.value)}><option value="">All categories</option>{categories.map(value=><option key={value}>{value}</option>)}</select>
      <select aria-label="Filter by age" value={params.get('age')||''} onChange={event=>update('age',event.target.value)}><option value="">Any age</option>{['1h','4h','24h','72h','7d','30d'].map(value=><option key={value} value={value}>At least {value}</option>)}</select>
      <select aria-label="Filter by entity" value={params.get('entityType')||''} onChange={event=>update('entityType',event.target.value)}><option value="">All entity types</option>{entities.map(value=><option key={value}>{value}</option>)}</select>
      <select aria-label="Filter by assigned domain" value={params.get('assignedDomain')||''} onChange={event=>update('assignedDomain',event.target.value)}><option value="">All assigned domains</option>{['finance','operations','support'].map(value=><option key={value}>{value}</option>)}</select>
      <input aria-label="Filter by currency" placeholder="Currency" value={params.get('currency')||''} onChange={event=>update('currency',event.target.value)}/>
    </div>
    {error&&<p role="alert">{error}</p>}
    {data&&data.items.length===0&&<section className="empty-state"><h2>No live exceptions</h2><p>No authorized item matches the selected filters.</p></section>}
    {data&&data.items.length>0&&<><div className="table-wrap"><table><thead><tr>{['Severity','Category','Issue','Safe reference','Current state','Waiting since','Age','Amount / currency','Recommended action'].map(value=><th key={value}>{value}</th>)}</tr></thead><tbody>{data.items.map(item=><tr key={item.id}><td><span className={`status-pill exception-${item.severity}`}>{label(item.severity)}</span></td><td>{label(item.category)}</td><td><button className="table-link exception-detail-button" onClick={()=>setSelected(item)}>{label(item.findingCode)}</button></td><td>{item.maskedReference}</td><td>{label(item.currentState)}</td><td>{date(item.stuckSince)}</td><td>{formatExceptionAge(item.ageSeconds)}</td><td>{formatExceptionAmount(item.amount,item.currency)}</td><td><Link to={item.destinationPath}>{item.recommendedAction}</Link></td></tr>)}</tbody></table></div>
      <div className="pager"><button disabled={data.page<=1} onClick={()=>update('page',String(data.page-1))}>Previous</button><span>Page {data.page} · {data.total} live items</span><button disabled={data.page*data.limit>=data.total} onClick={()=>update('page',String(data.page+1))}>Next</button></div></>}
    {selected&&<section className="exception-detail" aria-label="Selected exception detail"><header><div><span>{label(selected.severity)} · {label(selected.category)}</span><h2>{label(selected.findingCode)}</h2></div><button onClick={()=>setSelected(null)} aria-label="Close exception detail">Close</button></header><dl>
      <div><dt>Why it appears stuck</dt><dd>{selected.maskedReference} remains {label(selected.currentState)} beyond its approved operational threshold.</dd></div>
      <div><dt>Expected next step</dt><dd>{selected.recommendedAction}</dd></div>
      <div><dt>Waiting duration</dt><dd>{formatExceptionAge(selected.ageSeconds)} · since {date(selected.stuckSince)}</dd></div>
      <div><dt>Last safe activity</dt><dd>{date(selected.lastActivityAt)}</dd></div>
      <div><dt>Source</dt><dd>{label(selected.sourceSystem)}</dd></div>
    </dl><div className="detail-actions"><Link to={selected.destinationPath}>Open authoritative workspace</Link>{selected.relatedReconciliationFindingId&&<Link to={`/financial-reconciliation/${selected.relatedReconciliationFindingId}`}>Open Phase 17 finding</Link>}</div><p className="muted">This page does not change financial, support, notification, provider, or job state.</p></section>}
  </div>
}
