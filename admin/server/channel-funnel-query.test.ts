import{describe,expect,it}from'vitest'
import{parseChannelFunnelInput}from'./channel-funnel-query'
const parse=(q:string)=>parseChannelFunnelInput(new URL(`https://admin.test/api/admin/analytics/acquisition-funnel?${q}`),new Date('2026-10-14T12:00:00Z'))
describe('channel funnel query',()=>{
  it('defaults to a bounded signup cohort and first touch',()=>{const value=parse('preset=30d');expect(value?.view).toBe('cohort');expect(value?.attribution).toBe('first');expect(value?.limit).toBe(25)})
  it('accepts this_month with the next UTC month boundary',()=>{const value=parse('preset=this_month');expect(value?.period.start).toBe('2026-10-01T00:00:00.000Z');expect(value?.period.end).toBe('2026-11-01T00:00:00.000Z')})
  it('accepts this_year with the next UTC year boundary',()=>{const value=parse('preset=this_year');expect(value?.period.start).toBe('2026-01-01T00:00:00.000Z');expect(value?.period.end).toBe('2027-01-01T00:00:00.000Z')})
  it('accepts controlled filters and event view',()=>expect(parse('preset=7d&view=events&attribution=latest_meaningful&entry_channel=telegram&source=tiktok&medium=paid_social&campaign=ramadan_2027&advanced_dimension=content&page=2&limit=10')).not.toBeNull())
  it.each(['view=funnel','attribution=last','entry_channel=email','source=evil','medium=banner','campaign=%3Cscript%3E','page=0','limit=51','advanced_dimension=user_id'])('rejects arbitrary input: %s',value=>expect(parse(`preset=30d&${value}`)).toBeNull())
})
