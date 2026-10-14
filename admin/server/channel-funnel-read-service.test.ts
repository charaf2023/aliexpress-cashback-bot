import{describe,expect,it,vi}from'vitest'
const execute=vi.fn()
vi.mock('../../src/db/client',()=>({createDatabase:()=>({execute})}))
import{getChannelFunnelAnalytics}from'./channel-funnel-read-service'
const input={period:{preset:'30d',start:'2026-09-15T00:00:00.000Z',end:'2026-10-15T00:00:00.000Z',previousStart:null,previousEnd:null,granularity:'day',timezone:'UTC'},view:'cohort',attribution:'first',entryChannel:null,source:null,medium:null,campaign:null,advancedDimension:null,page:1,limit:25}as const
describe('channel funnel read service',()=>{
 it('represents disabled acquisition and shopping as unavailable, never zero',async()=>{execute.mockResolvedValueOnce({rows:[{stage_key:'signup',stage_ordinal:1,customer_count:4,availability:'available',overall_rate:'100.00',step_rate:null,sample_size:4},{stage_key:'shopper',stage_ordinal:2,customer_count:null,availability:'unavailable',overall_rate:null,step_rate:null,sample_size:4}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});const result=await getChannelFunnelAnalytics(input,{DATABASE_URL:'x',ACQUISITION_TRACKING_ENABLED:'false'});expect(result.coverage.shoppingActivityAvailable).toBe(false);expect(result.summary.shopper).toEqual({count:null,availability:'unavailable'});expect(result.channels.availability).toBe('unavailable')})
 it('enables collection only for exact true',async()=>{for(let i=0;i<4;i++)execute.mockResolvedValueOnce({rows:[]});const result=await getChannelFunnelAnalytics(input,{DATABASE_URL:'x',ACQUISITION_TRACKING_ENABLED:'TRUE'});expect(result.coverage.acquisitionTrackingEnabled).toBe(false)})
 it('queries bounded aggregate channels when explicitly enabled',async()=>{for(let i=0;i<5;i++)execute.mockResolvedValueOnce({rows:[]});const result=await getChannelFunnelAnalytics(input,{DATABASE_URL:'x',ACQUISITION_TRACKING_ENABLED:'true'});expect(result.channels.availability).toBe('available');expect(execute).toHaveBeenCalledTimes(13)})
})
