import { describe, expect, it } from 'vitest'
import { parseAnalyticsPeriod } from './analytics-query'

const now=new Date('2026-10-02T14:15:00.000Z')
const url=(query:string)=>new URL(`https://admin.test/api/admin/analytics?${query}`)

describe('analytics reporting periods',()=>{
  it('uses half-open UTC ranges and equal preceding windows',()=>{
    expect(parseAnalyticsPeriod(url('preset=7d'),now)).toMatchObject({
      start:'2026-09-26T00:00:00.000Z',end:'2026-10-03T00:00:00.000Z',
      previousStart:'2026-09-19T00:00:00.000Z',previousEnd:'2026-09-26T00:00:00.000Z',timezone:'UTC',granularity:'day',
    })
  })
  it('compares calendar months to the previous calendar month',()=>{
    expect(parseAnalyticsPeriod(url('preset=this_month'),now)).toMatchObject({
      start:'2026-10-01T00:00:00.000Z',end:'2026-11-01T00:00:00.000Z',
      previousStart:'2026-09-01T00:00:00.000Z',previousEnd:'2026-10-01T00:00:00.000Z',
    })
  })
  it('accepts an explicit custom half-open range and rejects invalid boundaries',()=>{
    expect(parseAnalyticsPeriod(url('preset=custom&start=2026-09-01&end=2026-10-01&granularity=week'),now)?.granularity).toBe('week')
    expect(parseAnalyticsPeriod(url('preset=custom&start=2026-10-01&end=2026-10-01'),now)).toBeNull()
    expect(parseAnalyticsPeriod(url('preset=custom&start=bad&end=2026-10-01'),now)).toBeNull()
  })
  it('does not invent a previous-period comparison for all time',()=>{
    expect(parseAnalyticsPeriod(url('preset=all_time'),now)).toMatchObject({previousStart:null,previousEnd:null})
  })
})
