import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ExpenseForm, ExpenseLedger, type ExpenseCategory } from './ExpenseLedger'
import { GrowthChart, KpiCard, LiabilityPanel, PeriodControls, RevenueChart } from './AnalyticsPage'

const noop=()=>{}
const categories:ExpenseCategory[]=[{id:1,code:'infrastructure',displayName:'Infrastructure',enabled:true,createdAt:'2026-10-01T00:00:00.000Z',updatedAt:'2026-10-01T00:00:00.000Z'}]

describe('business analytics UI',()=>{
  it('renders KPI meaning and finite previous-period comparisons',()=>{
    const html=renderToStaticMarkup(<KpiCard label="USD settled gross share less recorded expenses" value="$30.00" change="12.5" tone="green" detail="Not realized profit"/>)
    expect(html).toContain('USD settled gross share less recorded expenses');expect(html).toContain('+12.5%');expect(html).toContain('Not realized profit')
    expect(renderToStaticMarkup(<KpiCard label="Profit" value="$0.00" change={null} tone="green" detail="No activity"/>)).toContain('No comparable baseline')
  })
  it('renders all period presets, explicit custom boundaries, and granularity controls',()=>{
    const html=renderToStaticMarkup(<PeriodControls preset="custom" setPreset={noop} granularity="day" setGranularity={noop} start="2026-09-01" setStart={noop} end="2026-10-01" setEnd={noop}/>)
    expect(html).toContain('Today');expect(html).toContain('All time');expect(html).toContain('Start (inclusive)');expect(html).toContain('End (exclusive)');expect(html).toContain('Daily')
  })
  it('shows honest low-data states instead of decorative chart lines',()=>{
    const revenue=renderToStaticMarkup(<RevenueChart data={[{bucket:'2026-10-01T00:00:00.000Z',commissionUsd:'0',cashbackUsd:'0',grossMarginUsd:'0',expensesUsd:'0',estimatedProfitUsd:'0',commissionScale:'0',marginScale:'0',profitScale:'0'}]}/>)
    const growth=renderToStaticMarkup(<GrowthChart data={[{bucket:'2026-10-01T00:00:00.000Z',orders:0,validOrders:0,invalidOrders:0,settledOrders:0,newUsers:0}]}/>)
    expect(revenue).toContain('Not enough settled commission data yet.');expect(growth).toContain('No order or user activity')
  })
  it('includes labeled chart legends and liability definitions beyond color alone',()=>{
    const html=renderToStaticMarkup(<LiabilityPanel rows={[{state:'available',countAllCurrencies:1,usdCount:1,amountUsd:'7',sharePercent:'100'}]}/>)
    expect(html).toContain('Current withdrawable liability');expect(html).toContain('$7.00');expect(html).toContain('Current snapshot')
  })
  it('renders Finance expense controls only when allowed',()=>{
    expect(renderToStaticMarkup(<ExpenseLedger canManage/>)).toContain('+ Add expense')
    expect(renderToStaticMarkup(<ExpenseLedger canManage={false}/>)).not.toContain('+ Add expense')
  })
  it('defines a legitimate zero-row ledger state and does not leave loading visible after an error',()=>{
    const source=readFileSync('admin/app/ExpenseLedger.tsx','utf8')
    expect(source).toContain('No expense data recorded')
    expect(source).toContain('No sample expenses are created.')
    expect(source).toContain('!rows?(error?null:')
  })
  it('renders the complete expense form with original and reporting currency fields',()=>{
    const html=renderToStaticMarkup(<ExpenseForm categories={categories} onClose={noop} onSaved={noop}/>)
    expect(html).toContain('Expense name');expect(html).toContain('Original amount');expect(html).toContain('Date incurred (UTC)');expect(html).toContain('Withdrawal ID');expect(html).toContain('Accounting reason')
  })
  it('defines responsive layouts, visible focus treatment, and reduced motion',()=>{
    const css=readFileSync('admin/app/styles.css','utf8')
    expect(css).toContain('@media(max-width:900px)');expect(css).toContain('@media(max-width:560px)')
    expect(css).toContain(':focus-visible');expect(css).toContain('prefers-reduced-motion')
  })
  it('does not present settlement-basis contribution as realized or net profit',()=>{
    const page=readFileSync('admin/app/AnalyticsPage.tsx','utf8')
    const service=readFileSync('admin/server/analytics-read-service.ts','utf8')
    expect(page).toContain('USD settled gross share less recorded expenses')
    expect(page).not.toContain('Estimated net profit')
    expect(page).not.toContain('Profit after marketing')
    expect(page).not.toContain('Blended new-user CAC')
    expect(page).not.toContain('Blended ROAS')
    expect(page).toContain('Marketing spend per new user')
    expect(service).toContain('USD settled gross share less recorded expenses is negative')
  })
})
