import { describe,expect,it,vi } from 'vitest'

const {getOperationsOverview}=vi.hoisted(()=>({getOperationsOverview:vi.fn(async()=>({generatedAt:'2026-10-01T12:00:00.000Z',health:{database:'healthy'},facts:{}}))}))
vi.mock('./server/operations-read-service',()=>({getOperationsOverview}))
import {createAdminApp} from './worker'

const env={ASSETS:{fetch:async()=>new Response('asset')} as unknown as Fetcher}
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
    expect(JSON.parse(entry)).toMatchObject({event:'admin.operations_read_failed',readModel:'operations_overview',category:'permission_denied',sqlState:'42501'})
    expect(entry).not.toContain('credential-marker')
    expect(entry).not.toContain('sensitive row data')
    expect(entry).not.toContain('Cookie')
    log.mockRestore()
  })
})
