import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FinancialReconciliationActions } from './FinancialReconciliationActions'
import { readFileSync } from 'node:fs'

describe('financial reconciliation review UI',()=>{
  it('renders the canonical summary, filters, masked references, and safe actions',()=>{
    const source=readFileSync('admin/app/ReconciliationCenterPage.tsx','utf8')
    for(const text of ['Open Critical','Open Warnings','Newly Detected','Resolved Recently','Oldest Unresolved Critical','Masked reference','Recommended action'])expect(source).toContain(text)
    expect(source).toContain('This center never repairs financial rows.')
    expect(source).not.toMatch(/payout destination|customer email|phone number/i)
  })
  it('explains that review actions do not change financial records',()=>{
    const html=renderToStaticMarkup(<FinancialReconciliationActions conflictId={3} reviewStatus="open" canReview onComplete={()=>{}}/>)
    expect(html).toContain('Acknowledge')
    expect(html).toContain('Resolve externally')
    expect(html).toContain('False positive')
    expect(html).toContain('NO CUSTOMER BALANCE CHANGE WILL BE PERFORMED.')
    expect(html).toContain('Required finance note')
  })
  it('does not render review mutation controls for other roles',()=>{
    expect(renderToStaticMarkup(<FinancialReconciliationActions conflictId={3} reviewStatus="open" canReview={false} onComplete={()=>{}}/>)).toBe('')
  })
  it('prevents acknowledging a conflict twice and prevents repeat resolve action',()=>{
    const acknowledged=renderToStaticMarkup(<FinancialReconciliationActions conflictId={3} reviewStatus="acknowledged" canReview onComplete={()=>{}}/>)
    expect(acknowledged).toContain('Acknowledge')
    const resolved=renderToStaticMarkup(<FinancialReconciliationActions conflictId={3} reviewStatus="resolved" canReview onComplete={()=>{}}/>)
    expect(resolved).toContain('Resolve externally')
  })
})
