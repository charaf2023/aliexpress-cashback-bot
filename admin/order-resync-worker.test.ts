import { beforeEach, describe, expect, it, vi } from 'vitest'

const { resyncKnownOrder } = vi.hoisted(() => ({ resyncKnownOrder: vi.fn() }))
vi.mock('./server/order-resync', async original => ({
  ...await original<typeof import('./server/order-resync')>(), resyncKnownOrder,
}))
import { createAdminApp } from './worker'

const getFeatureControlDecision=vi.fn()

const env = {
  ASSETS:{fetch:async()=>new Response('asset')} as unknown as Fetcher,
  DATABASE_URL:'unused', ADMIN_ACTIONS_DATABASE_URL:'unused',
  ALIEXPRESS_APP_KEY:'unused', ALIEXPRESS_APP_SECRET:'unused',
  CF_ACCESS_TEAM_DOMAIN:'https://test-team.cloudflareaccess.com',
  MAIN_WORKER:{getFeatureControlDecision},
}
const url = 'https://admin.test/api/admin/actions/orders/987654321098/resync'
const headers:Record<string,string> = {
  'Cf-Access-Jwt-Assertion':'test-token', 'Content-Type':'application/json',
  Origin:'https://admin.test', Cookie:'admin_csrf=test-csrf', 'X-CSRF-Token':'test-csrf',
}
const validBody = { idempotencyKey:'order-resync-key-00001', reason:'Customer reported stale status', confirmResync:true }
const identity = (groups:string[]) => async () => ({
  email:'finance@example.test', subject:'verified-access-subject', groups,
  issuedAt:Math.floor(Date.now()/1000),
})
const fresh = vi.fn(async()=>({authenticatedAt:Math.floor(Date.now()/1000)}))

beforeEach(()=>{
  fresh.mockClear()
  resyncKnownOrder.mockReset().mockResolvedValue({
    resultCode:'NO_CHANGE', replayed:false, cooldownUntil:null,
    changedOrderCount:1, itemsCreated:0, itemsSettled:0, itemsCancelled:0,
    itemsReversed:0, settlementIssues:0, warnings:[], changedFields:['last_synced_at'],
  })
  getFeatureControlDecision.mockReset().mockResolvedValue({featureId:'SINGLE_ORDER_RECHECK',enabled:true})
})

describe('finance manual order resync route',()=>{
  it('requires finance Access authorization and confirmation, without extra recent auth',async()=>{
    const response=await createAdminApp(identity(['finance']),fresh).request(url,{method:'POST',headers,body:JSON.stringify(validBody)},env)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(fresh).not.toHaveBeenCalled()
    expect(resyncKnownOrder).toHaveBeenCalledWith(expect.objectContaining({
      orderId:'987654321098',actorSubject:'verified-access-subject',
      body:validBody,
    }),expect.anything())
    await expect(response.json()).resolves.toMatchObject({status:'NO_CHANGE',orderId:'987654321098'})
  })

  it.each(['operations','support','read_only','unknown'])('denies %s',async role=>{
    const response=await createAdminApp(identity([role]),fresh).request(url,{method:'POST',headers,body:JSON.stringify(validBody)},env)
    expect(response.status).toBe(403)
    expect(fresh).not.toHaveBeenCalled()
    expect(resyncKnownOrder).not.toHaveBeenCalled()
  })

  it('does not require an extra fresh Access assertion',async()=>{
    const stale=vi.fn(async()=>{throw new Error('stale')})
    const response=await createAdminApp(identity(['finance']),stale).request(url,{method:'POST',headers,body:JSON.stringify(validBody)},env)
    expect(response.status).toBe(200)
    expect(stale).not.toHaveBeenCalled()
    expect(resyncKnownOrder).toHaveBeenCalledOnce()
  })

  it('returns a safe 503 and performs no provider re-check when the control is disabled',async()=>{
    getFeatureControlDecision.mockResolvedValue({featureId:'SINGLE_ORDER_RECHECK',enabled:false})
    const response=await createAdminApp(identity(['finance']),fresh).request(url,{method:'POST',headers,body:JSON.stringify(validBody)},env)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({error:'feature_temporarily_unavailable'})
    expect(resyncKnownOrder).not.toHaveBeenCalled()
  })

  it.each([
    [{Origin:'https://other.test'},403], [{'X-CSRF-Token':''},403],
    [{Cookie:''},403], [{'Content-Type':'text/plain'},403],
  ] as const)('enforces the HTTP boundary %j',async(changes,status)=>{
    const response=await createAdminApp(identity(['finance']),fresh).request(url,{method:'POST',headers:{...headers,...changes},body:JSON.stringify(validBody)},env)
    expect(response.status).toBe(status)
    expect(resyncKnownOrder).not.toHaveBeenCalled()
  })

  it.each([
    {}, {...validBody,confirmResync:false}, {...validBody,reason:''},
    {...validBody,idempotencyKey:'short'}, {...validBody,amount:'10.27'},
  ])('rejects malformed action input %#',async invalid=>{
    const response=await createAdminApp(identity(['finance']),fresh).request(url,{method:'POST',headers,body:JSON.stringify(invalid)},env)
    expect(response.status).toBe(400)
    expect(resyncKnownOrder).not.toHaveBeenCalled()
  })

  it.each([
    ['COOLDOWN',429,'cooldown'],['RATE_LIMITED',429,'rate_limited'],
    ['PROVIDER_UNAVAILABLE',503,'provider_unavailable'],
    ['MALFORMED_PROVIDER_RESPONSE',502,'malformed_provider_response'],
    ['IDENTITY_CONFLICT',409,'identity_conflict'],['IN_PROGRESS',409,'conflict'],
  ] as const)('maps %s safely',async(resultCode,status,error)=>{
    resyncKnownOrder.mockResolvedValue({resultCode,replayed:false,cooldownUntil:null})
    const response=await createAdminApp(identity(['finance']),fresh).request(url,{method:'POST',headers,body:JSON.stringify(validBody)},env)
    expect(response.status).toBe(status)
    await expect(response.json()).resolves.toMatchObject({status:resultCode,error})
  })

  it('does not log provider payload, reason, or credentials',async()=>{
    const log=vi.spyOn(console,'log').mockImplementation(()=>undefined)
    await createAdminApp(identity(['finance']),fresh).request(url,{method:'POST',headers,body:JSON.stringify(validBody)},env)
    const output=log.mock.calls.flat().join(' ')
    expect(output).not.toContain(validBody.reason)
    expect(output).not.toMatch(/ALIEXPRESS_APP_SECRET|paid_amount|commission|test-token/i)
    log.mockRestore()
  })
})

