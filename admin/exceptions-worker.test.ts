import { describe,expect,it,vi } from 'vitest'

const {getExceptions}=vi.hoisted(()=>({getExceptions:vi.fn(async(_input,visibility)=>({summary:{urgent:0,needsAttention:0,oldestUnresolvedAt:null,customerMoneyBlocking:0,supportOverdue:0},items:[],page:1,limit:25,total:0,visibility}))}))
vi.mock('./server/exceptions-read-service',async(importOriginal)=>({
  ...await importOriginal<typeof import('./server/exceptions-read-service')>(),
  getExceptions,
}))
import { createAdminApp } from './worker'

const identity=(role:string)=>async()=>({email:'staff@example.test',subject:'staff',groups:[role],issuedAt:null})
const env={ASSETS:{fetch:async()=>new Response('asset')} as unknown as Fetcher,MAIN_WORKER:{}}

describe('protected read-only exceptions endpoint',()=>{
  it.each([
    ['owner',{financial:true,operations:true,support:true}],
    ['finance',{financial:true,operations:false,support:false}],
    ['operations',{financial:false,operations:true,support:true}],
    ['support',{financial:false,operations:false,support:true}],
  ])('scopes %s to approved domains',async(role,visibility)=>{
    const response=await createAdminApp(identity(role as string)).request('https://admin.test/api/admin/exceptions',{headers:{'Cf-Access-Jwt-Assertion':'test'}},env)
    expect(response.status).toBe(200)
    expect(getExceptions).toHaveBeenLastCalledWith(expect.objectContaining({page:1,limit:25}),visibility,expect.anything())
  })
  it('denies read-only and rejects malformed filters',async()=>{
    expect((await createAdminApp(identity('read_only')).request('https://admin.test/api/admin/exceptions',{headers:{'Cf-Access-Jwt-Assertion':'test'}},env)).status).toBe(403)
    expect((await createAdminApp(identity('finance')).request('https://admin.test/api/admin/exceptions?category=ledger',{headers:{'Cf-Access-Jwt-Assertion':'test'}},env)).status).toBe(400)
  })
  it('has no Phase 18 mutation endpoint',async()=>{
    const response=await createAdminApp(identity('owner')).request('https://admin.test/api/admin/exceptions',{method:'POST',headers:{'Cf-Access-Jwt-Assertion':'test'}} as RequestInit,env)
    expect(response.status).toBe(404)
  })
})
