import { describe,expect,it,vi } from 'vitest'

const facts={jobs:[],recentJobFailures:0,overlappingRuns24h:0,providerStaleOrders:0,ordersNeedingReview:0,manuallyResyncedOrders24h:0,
  notifications:{pending:0,sending:0,failed:0,unacknowledgedFailed:0,oldestUnresolvedAt:null},funding:{eligibleItems:0,staleDrafts:0,blockedDrafts:0,oldestWaitingAt:null},
  withdrawals:{requested:0,processing:0,oldestRequestedAt:null,oldestProcessingAt:null,failedEffectiveAllocations:0,activeReplacementRequests:0},conflicts:{open:0,acknowledged:0,oldestOpenAt:null,recent:0}}
const {getOperationsOverview}=vi.hoisted(()=>({getOperationsOverview:vi.fn(async()=>({generatedAt:'2026-10-01T12:00:00.000Z',health:{database:'healthy'},facts}))}))
vi.mock('./server/operations-read-service',()=>({getOperationsOverview}))
import {createAdminApp} from './worker'

const env={ASSETS:{fetch:async()=>new Response('asset')} as unknown as Fetcher,MAIN_WORKER:{getRuntimeHealthSnapshot:async()=>null}}
const identity=(groups:string[])=>async()=>({email:'staff@example.test',subject:'staff',groups,issuedAt:null})

describe('protected Operations endpoint',()=>{
  it.each(['read_only','support','operations','finance'])('allows safe dashboard reads for %s',async role=>{
    const response=await createAdminApp(identity([role])).request('https://admin.test/api/admin/operations',{headers:{'Cf-Access-Jwt-Assertion':'test'}},env)
    expect(response.status).toBe(200)
    expect(getOperationsOverview).toHaveBeenCalled()
  })
  it('denies identities without an approved admin role',async()=>{
    const response=await createAdminApp(identity([])).request('https://admin.test/api/admin/operations',{headers:{'Cf-Access-Jwt-Assertion':'test'}},env)
    expect(response.status).toBe(403)
  })
  it('returns a safe database failure response without connection details',async()=>{
    const log=vi.spyOn(console,'error').mockImplementation(()=>{})
    const failure=Object.assign(new Error('credential-marker and sensitive row data'),{code:'42501'})
    getOperationsOverview.mockRejectedValueOnce(failure)
    const response=await createAdminApp(identity(['operations'])).request('https://admin.test/api/admin/operations',{headers:{'Cf-Access-Jwt-Assertion':'test'}},env)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({error:'unavailable',database:{status:'critical'}})
    const entry=String(log.mock.calls[0]?.[0]??'')
    expect(JSON.parse(entry)).toMatchObject({event:'database_unavailable',component:'database',operation:'operations_overview',outcome:'failed',failure_category:'permission_denied',sqlState:'42501'})
    expect(entry).not.toContain('credential-marker')
    expect(entry).not.toContain('sensitive row data')
    expect(entry).not.toContain('Cookie')
    log.mockRestore()
  })
})
