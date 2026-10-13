import { describe,expect,it } from 'vitest'
import { readFileSync } from 'node:fs'
import { normalizeLiveExceptions } from './exceptions-read-service'

const now=Date.parse('2026-10-13T12:00:00.000Z')
const row=(overrides:Record<string,unknown>={})=>({key:'1',category:'funding',findingCode:'funding_draft_stale',severity:'attention',entityType:'funding_batch',
  maskedReference:'Funding batch …0001',currentState:'draft',stuckSince:'2026-10-06T12:00:00.000Z',lastActivityAt:null,assignedDomain:'finance',
  recommendedAction:'Open funding.',destinationPath:'/funding/1',currency:'USD',amount:'123.450000',sourceSystem:'funding',relatedReconciliationFindingId:null,...overrides})

describe('normalized live exception queue',()=>{
  it('keeps manual-review delivery urgent while not-applicable delivery is absent from SQL evidence',()=>{
    const source=readFileSync(new URL('./exceptions-read-service.ts',import.meta.url),'utf8')
    expect(source).toContain("when n.status='manual_review' then 'notification_manual_review'")
    expect(source).not.toMatch(/n\.status\s*=\s*'not_applicable'/)
  })
  it('keeps exact decimal strings and calculates only integer age seconds',()=>{
    const result=normalizeLiveExceptions([row()] as never,{page:1,limit:25},now)
    expect(result.items[0]).toMatchObject({amount:'123.450000',currency:'USD',ageSeconds:604800})
    expect(typeof result.items[0].amount).toBe('string')
  })
  it('deduplicates deterministic IDs and retains the highest operational severity',()=>{
    const result=normalizeLiveExceptions([row(),row({severity:'urgent'})] as never,{page:1,limit:25},now)
    expect(result.total).toBe(1)
    expect(result.items[0]).toMatchObject({id:'funding:funding_draft_stale:funding_batch:1',severity:'urgent'})
  })
  it('clears live items when progressed evidence is absent',()=>{
    expect(normalizeLiveExceptions([],{page:1,limit:25},now)).toMatchObject({total:0,items:[]})
  })
  it('keeps currencies isolated and filters by the exact row currency',()=>{
    const result=normalizeLiveExceptions([row(),row({key:'2',currency:'EUR',amount:'90.10'})] as never,{page:1,limit:25,currency:'EUR'},now)
    expect(result.total).toBe(1)
    expect(result.items[0]).toMatchObject({currency:'EUR',amount:'90.10'})
  })
  it('supports exact age boundaries and every normalized category',()=>{
    const categories=['orders','funding','withdrawals','payout_allocations','reconciliation','support','notifications','system_jobs'] as const
    const rows=categories.map((category,index)=>row({key:String(index),category,stuckSince:index===0?'2026-10-13T11:00:01.000Z':'2026-10-13T11:00:00.000Z'}))
    const result=normalizeLiveExceptions(rows as never,{page:1,limit:25,ageBand:'1h'},now)
    expect(result.items.map(item=>item.category)).not.toContain('orders')
    expect(new Set(result.items.map(item=>item.category))).toEqual(new Set(categories.slice(1)))
  })
  it('projects one Phase 17 finding reference without duplicating its truth',()=>{
    const projection=row({category:'reconciliation',findingCode:'reconciliation_critical_overdue',entityType:'reconciliation_finding',relatedReconciliationFindingId:'42',key:'42'})
    const result=normalizeLiveExceptions([projection,projection] as never,{page:1,limit:25},now)
    expect(result.total).toBe(1)
    expect(result.items[0].relatedReconciliationFindingId).toBe('42')
  })
})
