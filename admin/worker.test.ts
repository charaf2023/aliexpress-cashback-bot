import { describe, expect, it, vi } from 'vitest'

vi.mock('./server/read-service', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/read-service')>(),
  getReadOnlySettings: vi.fn(async () => ({ targetMarket: 'DZ', settings: [
    { versionId: 1, code: 'minimum_withdrawal_usd', value: '5.00', rawValue: '5.00', effectiveFrom: '2026-09-01T00:00:00Z', effectiveTo: null, changedBy: 'finance', reason: 'current policy' },
    { versionId: 2, code: 'customer_share_bps', value: '30', rawValue: 3000, effectiveFrom: '2026-09-01T00:00:00Z', effectiveTo: null, changedBy: 'finance', reason: 'current policy' },
  ], history: [] })),
  listFunding: vi.fn(async () => ({ items: [], page: 1, limit: 25, total: 0, metrics: { draftCount: 0, staleDraftCount: 0, blockedDraftCount: 0, confirmedLast30Days: 0, staleThresholdDays: 7, eligibleByCurrency: [] } })),
  listUsers: vi.fn(async () => ({items:[{id:7,customer:'••••1234'}],page:1,limit:25,total:1})),
  getTelegramCustomerMetrics: vi.fn(async () => ({linkedCustomers:4,activeLinkedCustomers:3,closedLinkedCustomers:1})),
  getUserDetail: vi.fn(async (id:number) => id===7?({id:7,customer:'••••1234',balances:[{currency:'USD',state:'available',amount:'0.30'}],warnings:[]}):null),
  listCustomerSupportSection: vi.fn(async () => ({items:[{id:2,event_type:'cashback_available'}],page:1,limit:25,total:1})),
}))

vi.mock('./server/customer-access', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/customer-access')>(),
  changeCustomerAccess: vi.fn(async (action: string) => action === 'unblock' ? 'active' : action === 'block' ? 'blocked' : 'deleted'),
}))

vi.mock('./server/order-delete', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/order-delete')>(),
  deleteUnprocessedOrder: vi.fn(async () => 'deleted'),
}))

vi.mock('./server/notification-actions', () => ({ retryFailedNotification: vi.fn(async () => ({ result_code: 'retry_scheduled', resulting_status: 'pending', resulting_attempt_count: 3 })) }))
vi.mock('./server/analytics-read-service', async (importOriginal) => ({
  ...await importOriginal<typeof import('./server/analytics-read-service')>(),
  listExpenses:vi.fn(async(input:{page:number;limit:number})=>({items:[],page:input.page,limit:input.limit,total:0})),
  listExpenseCategories:vi.fn(async()=>({items:[]})),
}))
vi.mock('./server/channel-funnel-read-service',async(importOriginal)=>({
  ...await importOriginal<typeof import('./server/channel-funnel-read-service')>(),
  getChannelFunnelAnalytics:vi.fn(async()=>({coverage:{acquisitionTrackingEnabled:false,acquisitionDataAvailable:false,shoppingActivityAvailable:false},funnel:[]})),
}))
vi.mock('./server/financial-reconciliation-read-service',()=>({
  listFinancialReconciliationConflicts:vi.fn(async()=>({items:[],page:1,limit:25,total:0,metrics:{openCount:0,oldestOpenAt:null,detectedLast24Hours:0,staleThresholdHours:72}})),
  getFinancialReconciliationConflict:vi.fn(async(id:number)=>id===8?({id:8,reviewStatus:'open'}):null),
  listActiveFinancialReconciliationConflictsForOrder:vi.fn(async()=>[]),
}))
vi.mock('./server/financial-reconciliation-actions',()=>({
  parseFinancialReconciliationReviewBody:(body:Record<string,unknown>)=>body?.confirmReview===true&&typeof body.idempotencyKey==='string'&&typeof body.reason==='string'?{confirmReview:true,idempotencyKey:body.idempotencyKey,reason:body.reason}:null,
  reviewFinancialReconciliationConflict:vi.fn(async()=>({resultCode:'acknowledged',resultingStatus:'acknowledged',reviewedAt:'2026-09-30T10:00:00Z'})),
}))
vi.mock('./server/notification-read-service', () => ({
  getNotificationDetail: vi.fn(async (id:number) => id === 1 ? ({ id:1,eventType:'order_detected',status:'failed',createdAt:'2026-01-01T00:00:00.000Z',availableAt:'2026-01-01T00:00:00.000Z',deliveryAttempts:8,automaticRetryCeiling:8,automaticRetriesExhausted:true,manualRetryUsed:false,retryEligible:true,retryReason:'eligible',lastAttemptAt:null,failureCategory:'Delivery failed',lockState:'not_locked',lockedAt:null,staleLock:false,staleLockMinutes:10,sentAt:null }) : null),
  listNotificationActionAudit: vi.fn(async () => ([{ occurredAt:'2026-01-01T00:00:00.000Z',actor:'support@example.test',actorRole:'support',actionType:'notification.retry',requestId:'safe-request',reason:'delivery review',outcome:'completed',beforeState:'failed',afterState:'pending',errorCategory:null }]))
}))
import { ADMIN_ORDER_STATUSES, ADMIN_WITHDRAWAL_STATUSES } from './server/read-service'
import { createAdminApp, parsePageInput } from './worker'

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  DATABASE_URL: 'unused',
  CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'test-audience',
}

const verified = async () => ({ email: 'staff@example.test', subject: 'staff', groups: ['read_only'], issuedAt: null })
const support = async () => ({ email: 'support@example.test', subject: 'support', groups: ['support'], issuedAt: null })
const finance = async () => ({ email: 'finance@example.test', subject: 'finance', groups: ['finance'], issuedAt: null })

describe('admin Worker hardening', () => {
  it('restricts acquisition funnel analytics to Finance/Owner capability and validates input',async()=>{
    const request={headers:{'Cf-Access-Jwt-Assertion':'test-token'}}
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/analytics/acquisition-funnel?preset=30d',request,env)).status).toBe(403)
    expect((await createAdminApp(finance).request('https://admin.test/api/admin/analytics/acquisition-funnel?preset=30d&source=forged',request,env)).status).toBe(400)
    expect((await createAdminApp(finance).request('https://admin.test/api/admin/analytics/acquisition-funnel?preset=30d',request,env)).status).toBe(200)
  })
  it('validates supported filters and pagination without passing arbitrary states', () => {
    expect(parsePageInput(
      new URL('https://admin.test/?page=2&limit=25&search=1005&status=pending&user=7'),
      { allowSearch: true, allowUser: true, statuses: ADMIN_ORDER_STATUSES },
    )).toEqual({ page: 2, limit: 25, search: '1005', status: 'pending', userId: 7 })
    expect(parsePageInput(
      new URL('https://admin.test/?status=not-real'),
      { statuses: ADMIN_WITHDRAWAL_STATUSES },
    )).toBeNull()
    expect(parsePageInput(new URL('https://admin.test/?limit=101'))).toBeNull()
    expect(parsePageInput(
      new URL('https://admin.test/?providerStatus=Invalid&cashbackState=paid&needsReview=true&syncAgeHours=48'),
      { allowOrderFilters: true },
    )).toMatchObject({ providerStatus:'Invalid',cashbackState:'paid',needsReview:true,syncAgeHours:48 })
    expect(parsePageInput(
      new URL('https://admin.test/?providerStatus=Forged'),
      { allowOrderFilters: true },
    )).toBeNull()
  })

  it('sets security headers on API responses', async () => {
    const response = await createAdminApp(verified).request('https://admin.test/api/health', {}, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
  })

  it('distinguishes unauthenticated, invalid, unknown, and recognized staff identities', async () => {
    const app = createAdminApp(verified)
    expect((await app.request('https://admin.test/api/admin/me')).status).toBe(401)
    expect((await createAdminApp(async () => { throw new Error('invalid') }).request('https://admin.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': 'bad' } }, env)).status).toBe(401)
    expect((await createAdminApp(async () => ({ email: 'staff@example.test', subject: 'unknown', groups: [], issuedAt: null })).request('https://admin.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': 'test-token' } }, env)).status).toBe(403)
    const finance = await createAdminApp(async () => ({ email: 'staff@example.test', subject: 'finance', groups: ['finance'], issuedAt: null })).request('https://admin.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': 'test-token' } }, env)
    expect(finance.status).toBe(200)
    await expect(finance.json()).resolves.toMatchObject({ roles: ['finance'], roleLabel: 'Finance', capabilities: expect.arrayContaining(['business_settings_manage', 'funding_confirm', 'order_resync']) })
  })

  it('resolves staff roles through the full Access identity when the JWT omitted group claims', async () => {
    const app = createAdminApp(
      async () => ({ email: 'staff@example.test', subject: 'staff', groups: [], issuedAt: null }),
      async (_request, identity) => ({ ...identity, groups: ['finance'] }),
    )
    const response = await app.request('https://admin.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': 'test-token' } }, env)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ roleLabel: 'Finance', capabilities: expect.arrayContaining(['business_settings_manage']) })
  })

  it('maps only the verified Access subject and ignores a spoofed frontend subject', async () => {
    const verifier = async () => ({ email: 'staff@example.test', subject: 'verified-subject', groups: ['generic-membership'], issuedAt: null })
    const mapped = await createAdminApp(verifier).request(
      'https://admin.test/api/admin/me?subject=spoofed-subject',
      { headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'X-Admin-Subject': 'spoofed-subject' } },
      { ...env, ADMIN_FINANCE_SUBJECTS: 'verified-subject' },
    )
    expect(mapped.status).toBe(200)
    await expect(mapped.json()).resolves.toMatchObject({ roles: ['finance'], roleLabel: 'Finance' })

    const denied = await createAdminApp(async () => ({
      email: 'staff@example.test', subject: 'unknown-subject', groups: ['generic-membership'], issuedAt: null,
    })).request(
      'https://admin.test/api/admin/me?subject=verified-subject',
      { headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'X-Admin-Subject': 'verified-subject' } },
      { ...env, ADMIN_FINANCE_SUBJECTS: 'verified-subject' },
    )
    expect(denied.status).toBe(403)
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects %s mutation routes', async (method) => {
    const response = await createAdminApp(verified).request(
      'https://admin.test/api/admin/settings',
      { method, headers: { 'Cf-Access-Jwt-Assertion': 'test-token' } },
      env,
    )
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toEqual({ error: 'not_found' })
  })
  it('fails closed for read-only actors and missing CSRF/origin', async () => {
    const denied = await createAdminApp(verified).request('https://admin.test/api/admin/actions/notifications/1/retry', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json', origin: 'https://admin.test', cookie: 'admin_csrf=t' }, body: JSON.stringify({ idempotencyKey: 'request-1234567890', reason: 'safe reason' }) }, env)
    expect(denied.status).toBe(403)
    const missing = await createAdminApp(support).request('https://admin.test/api/admin/actions/notifications/1/retry', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json' }, body: JSON.stringify({ idempotencyKey: 'request-1234567890', reason: 'safe reason' }) }, env)
    expect(missing.status).toBe(403)
  })

  it('keeps profit analytics and expense mutations Finance-only',async()=>{
    const headers={'Cf-Access-Jwt-Assertion':'test-token'}
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/analytics?preset=30d',{headers},env)).status).toBe(403)
    expect((await createAdminApp(support).request('https://admin.test/api/admin/expenses?page=1&limit=25',{headers},env)).status).toBe(403)
    const missingProtection=await createAdminApp(finance).request('https://admin.test/api/admin/actions/expenses',{method:'POST',headers:{...headers,'content-type':'application/json'},body:'{}'},env)
    expect(missingProtection.status).toBe(403)
    await expect(missingProtection.json()).resolves.toEqual({error:'origin_required'})
  })

  it('serves the exact default expense-ledger UI request with a legitimate zero-row page',async()=>{
    const response=await createAdminApp(finance).request(
      'https://admin.test/api/admin/expenses?page=1&limit=100&status=active',
      {headers:{'Cf-Access-Jwt-Assertion':'test-token'}},env,
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({items:[],page:1,limit:100,total:0})
  })

  it('returns safe notification detail and audit data through Access-protected GET routes', async () => {
    const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }
    const detail = await createAdminApp(verified).request('https://admin.test/api/admin/notifications/1', { headers }, env)
    expect(detail.status).toBe(200)
    await expect(detail.json()).resolves.not.toHaveProperty('payload')
    const audit = await createAdminApp(verified).request('https://admin.test/api/admin/notifications/1/audit', { headers }, env)
    expect(audit.status).toBe(200)
    const body = await audit.json() as {items:Array<Record<string,unknown>>}
    expect(body.items[0]).toMatchObject({ actionType:'notification.retry', reason:'delivery review' })
    expect(body.items[0]).not.toHaveProperty('destination')
  })

  it('returns the same safe 404 for missing notification detail and audit', async () => {
    const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/notifications/2', { headers }, env)).status).toBe(404)
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/notifications/2/audit', { headers }, env)).status).toBe(404)
  })

  it('accepts a support-authorized retry through the protected request contract', async () => {
    const response = await createAdminApp(support).request('https://admin.test/api/admin/actions/notifications/1/retry', { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json', origin: 'https://admin.test', cookie: 'admin_csrf=test-csrf', 'x-csrf-token': 'test-csrf' }, body: JSON.stringify({ idempotencyKey: 'request-1234567890', reason: 'delivery review' }) }, { ...env, ADMIN_ACTIONS_DATABASE_URL: 'configured' })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ status: 'retry_scheduled', notificationId: 1 })
  })

  it('allows only Owner and Finance to view and review reconciliation',async()=>{
    const owner=async()=>({email:'owner@example.test',subject:'owner-subject',groups:['owner'],issuedAt:null})
    const operations=async()=>({email:'operations@example.test',subject:'operations-subject',groups:['operations'],issuedAt:null})
    const headers={'Cf-Access-Jwt-Assertion':'test-token'}
    expect((await createAdminApp(finance).request('https://admin.test/api/admin/financial-reconciliation?reviewStatus=all',{headers},env)).status).toBe(200)
    expect((await createAdminApp(owner).request('https://admin.test/api/admin/financial-reconciliation',{headers},env)).status).toBe(200)
    const financeDetail=await createAdminApp(finance).request('https://admin.test/api/admin/financial-reconciliation/8',{headers},env)
    expect(financeDetail.status).toBe(200)
    await expect(financeDetail.json()).resolves.toMatchObject({canReview:true})
    const ownerDetail=await createAdminApp(owner).request('https://admin.test/api/admin/financial-reconciliation/8',{headers},env)
    await expect(ownerDetail.json()).resolves.toMatchObject({canReview:true})
    for(const identity of [verified,support,operations]) {
      expect((await createAdminApp(identity).request('https://admin.test/api/admin/financial-reconciliation',{headers},env)).status).toBe(403)
      expect((await createAdminApp(identity).request('https://admin.test/api/admin/financial-reconciliation/8',{headers},env)).status).toBe(403)
    }
  })

  it.each(['read_only','support','operations','finance'] as const)('%s reads Settings and Funding with capability-specific controls', async (role) => {
    const staff = async () => ({ email: 'staff@example.test', subject: 'staff', groups: [role], issuedAt: null })
    const headers = { 'Cf-Access-Jwt-Assertion': 'test-token' }
    const app = createAdminApp(staff)
    const settings = await app.request('https://admin.test/api/admin/settings', { headers }, env)
    expect(settings.status).toBe(200)
    await expect(settings.json()).resolves.toMatchObject({
      settings: expect.arrayContaining([expect.objectContaining({ code: 'minimum_withdrawal_usd', value: '5.00' }), expect.objectContaining({ code: 'customer_share_bps', value: '30', rawValue: 3000 })]),
      canManage: role === 'finance',
    })
    const funding = await app.request('https://admin.test/api/admin/funding', { headers }, env)
    expect(funding.status).toBe(200)
    await expect(funding.json()).resolves.toMatchObject({ items: [], canCreate: role === 'finance' })
  })

  it.each(['read_only','support','operations','finance'] as const)('allows %s to read the customer support console only',async(role)=>{
    const staff=async()=>({email:'staff@example.test',subject:'staff-subject',groups:[role],issuedAt:null})
    const headers={'Cf-Access-Jwt-Assertion':'test-token'}
    const app=createAdminApp(staff)
    const overview=await app.request('https://admin.test/api/admin/users/7', {headers}, env)
    expect(overview.status).toBe(200)
    const section=await app.request('https://admin.test/api/admin/users/7/notifications?page=1&limit=25',{headers},env)
    expect(section.status).toBe(200)
    await expect(section.json()).resolves.not.toHaveProperty('destination_data')
    expect((await app.request('https://admin.test/api/admin/users/7/not-a-section',{headers},env)).status).toBe(404)
  })

  it('gates customer email visibility and serves aggregate Telegram metrics',async()=>{
    const {listUsers,getUserDetail}=await import('./server/read-service')
    const headers={'Cf-Access-Jwt-Assertion':'test-token'}
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/users',{headers},env)).status).toBe(200)
    expect(vi.mocked(listUsers).mock.lastCall?.[2]).toBe(false)
    expect((await createAdminApp(verified).request('https://admin.test/api/admin/users/7',{headers},env)).status).toBe(200)
    expect(vi.mocked(getUserDetail).mock.lastCall?.[2]).toBe(false)
    expect((await createAdminApp(support).request('https://admin.test/api/admin/users?search=amine%40example.com',{headers},env)).status).toBe(200)
    expect(vi.mocked(listUsers).mock.lastCall?.[2]).toBe(true)
    const metrics=await createAdminApp(support).request('https://admin.test/api/admin/users/telegram-metrics',{headers},env)
    expect(metrics.status).toBe(200)
    await expect(metrics.json()).resolves.toEqual({linkedCustomers:4,activeLinkedCustomers:3,closedLinkedCustomers:1})
  })

  it('requires Owner, origin, CSRF, reason, DELETE, and acknowledgement to delete a customer',async()=>{
    const owner=async()=>({email:'owner@example.test',subject:'owner',groups:['owner'],issuedAt:null})
    const endpoint='https://admin.test/api/admin/actions/users/7/delete'
    const base={'Cf-Access-Jwt-Assertion':'test-token','content-type':'application/json'}
    const protectedHeaders={...base,origin:'https://admin.test',cookie:'admin_csrf=csrf','x-csrf-token':'csrf'}
    const body={reason:'Customer requested account deletion',confirmation:'DELETE',acknowledged:true}
    const request=(app:ReturnType<typeof createAdminApp>,headers:Record<string,string>,value:unknown)=>app.request(endpoint,{method:'POST',headers,body:JSON.stringify(value)},{...env,ADMIN_ACTIONS_DATABASE_URL:'unused'})
    expect((await request(createAdminApp(finance),protectedHeaders,body)).status).toBe(403)
    expect((await request(createAdminApp(owner),base,body)).status).toBe(403)
    for(const invalid of [{...body,reason:'   '},{...body,confirmation:'delete'},{...body,acknowledged:false}])
      expect((await request(createAdminApp(owner),protectedHeaders,invalid)).status).toBe(422)
    const response=await request(createAdminApp(owner),protectedHeaders,body)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({status:'deleted',financialHistoryPreserved:true})
  })

  it('requires Owner and distinct confirmations to block or unblock a customer',async()=>{
    const owner=async()=>({email:'owner@example.test',subject:'owner',groups:['owner'],issuedAt:null})
    const headers={'Cf-Access-Jwt-Assertion':'test-token','content-type':'application/json',origin:'https://admin.test',cookie:'admin_csrf=csrf','x-csrf-token':'csrf'}
    const call=(app:ReturnType<typeof createAdminApp>,action:string,body:unknown)=>app.request(`https://admin.test/api/admin/actions/users/7/${action}`,
      {method:'POST',headers,body:JSON.stringify(body)},{...env,ADMIN_ACTIONS_DATABASE_URL:'unused'})
    expect((await call(createAdminApp(finance),'block',{reason:'Owner reason',confirmation:'BLOCK',acknowledged:true})).status).toBe(403)
    expect((await call(createAdminApp(owner),'block',{reason:'Owner reason',confirmation:'DELETE',acknowledged:true})).status).toBe(422)
    expect((await call(createAdminApp(owner),'block',{reason:'Owner reason',confirmation:'BLOCK',acknowledged:false})).status).toBe(422)
    expect((await call(createAdminApp(owner),'block',{reason:'Owner reason',confirmation:'BLOCK',acknowledged:true})).status).toBe(200)
    expect((await call(createAdminApp(owner),'unblock',{reason:'Appeal accepted',confirmation:'UNBLOCK'})).status).toBe(200)
  })

  it('requires Owner, origin, CSRF, reason, typed DELETE, and acknowledgement for an order', async () => {
    const owner = async () => ({ email: 'owner@example.test', subject: 'owner', groups: ['owner'], issuedAt: null })
    const endpoint = 'https://admin.test/api/admin/actions/orders/123456789012/delete'
    const base = { 'Cf-Access-Jwt-Assertion': 'test-token', 'content-type': 'application/json' }
    const guarded = { ...base, origin: 'https://admin.test', cookie: 'admin_csrf=csrf', 'x-csrf-token': 'csrf' }
    const submit = (app: ReturnType<typeof createAdminApp>, headers: Record<string,string>, body: unknown) =>
      app.request(endpoint, { method: 'POST', headers, body: JSON.stringify(body) }, { ...env, ADMIN_ACTIONS_DATABASE_URL: 'unused' })
    const valid = { reason: 'Mistaken test order', confirmation: 'DELETE', acknowledged: true }
    expect((await submit(createAdminApp(finance), guarded, valid)).status).toBe(403)
    expect((await submit(createAdminApp(owner), base, valid)).status).toBe(403)
    expect((await submit(createAdminApp(owner), guarded, { ...valid, reason: '  ' })).status).toBe(422)
    expect((await submit(createAdminApp(owner), guarded, { ...valid, confirmation: 'delete' })).status).toBe(422)
    expect((await submit(createAdminApp(owner), guarded, { ...valid, acknowledged: false })).status).toBe(422)
    const response = await submit(createAdminApp(owner), guarded, valid)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ status: 'deleted', financialHistoryPreserved: true })
  })

  it('denies customer-console reads to identities with no recognized staff role',async()=>{
    const headers={'Cf-Access-Jwt-Assertion':'test-token'}
    const app=createAdminApp(async()=>({email:'staff@example.test',subject:'unknown',groups:['employees'],issuedAt:null}))
    expect((await app.request('https://admin.test/api/admin/users',{headers},env)).status).toBe(403)
    expect((await app.request('https://admin.test/api/admin/users/7',{headers},env)).status).toBe(403)
    expect((await app.request('https://admin.test/api/admin/users/7/orders',{headers},env)).status).toBe(403)
  })

  it('requires finance, Origin, CSRF, JSON, reason, and confirmation for review actions',async()=>{
    const finance=async()=>({email:'finance@example.test',subject:'finance-subject',groups:['finance'],issuedAt:null})
    const request=(headers:Record<string,string>,body:unknown)=>createAdminApp(finance).request('https://admin.test/api/admin/actions/financial-reconciliation/8/acknowledge',{
      method:'POST',headers:{'Cf-Access-Jwt-Assertion':'test-token',...headers},body:JSON.stringify(body),
    },{...env,ADMIN_ACTIONS_DATABASE_URL:'unused'})
    const valid={idempotencyKey:'reconciliation-review-0001',reason:'Reviewing provider discrepancy',confirmReview:true}
    const response=await request({'content-type':'application/json',origin:'https://admin.test',cookie:'admin_csrf=csrf', 'x-csrf-token':'csrf'},valid)
    expect(response.status).toBe(200)
    expect((await request({'content-type':'application/json'},valid)).status).toBe(403)
    expect((await request({'content-type':'application/json',origin:'https://admin.test',cookie:'admin_csrf=csrf','x-csrf-token':'csrf'},{...valid,confirmReview:false})).status).toBe(400)
  })
})
