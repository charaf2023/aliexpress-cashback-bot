import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerAuthEnv } from './config'
import { sha256Base64Url } from './crypto'
import { completeGoogleWebLogin, googleAuthCookieNames, postPendingIdentityDecision,
  getConnectedProviders, startGoogleWebLogin, type GoogleAuthDependencies } from './google-http'
import { customerAuthCookieNames } from './http'
import type { CustomerIdentityStore, IdentityProvider, PendingIdentityRecord, VerifiedProviderIdentity } from './identity-store'
import type { CustomerAuthStore, CustomerSessionRecord, OidcFlowClaimFailureReason, OidcFlowRecord } from './store'
import { FEATURE_CONTROL_IDS } from '../feature-controls/registry'
import { resetFeatureControlCacheForTest } from '../feature-controls/service'

const origin='https://cashly.example'; const now=new Date('2026-10-06T12:00:00Z')
const allow={limit:async()=>({success:true})}
const enabledFeatureSnapshot={loadedAt:Date.now(),controls:Object.fromEntries(FEATURE_CONTROL_IDS.map((featureId,index)=>[featureId,{
  featureId,enabled:true,version:index+1,effectiveAt:'2026-10-10T00:00:00.000Z',disabledUntil:null,
}]))}
const env={ DATABASE_URL:'unused',CASHLY_WEB_ORIGIN:origin,
  GOOGLE_OIDC_CLIENT_ID:'cashly-web.apps.googleusercontent.com',GOOGLE_OIDC_CLIENT_SECRET:'development-secret-value',
  GOOGLE_OIDC_CALLBACK_URL:`${origin}/auth/google/callback`,
  CUSTOMER_READ_BURST_LIMITER:allow,CUSTOMER_READ_MINUTE_LIMITER:allow,
  IDENTITY_DECISION_BURST_LIMITER:allow,IDENTITY_DECISION_MINUTE_LIMITER:allow,
  FEATURE_CONTROL_COORDINATOR:{getByName:()=>({getSnapshot:async()=>({snapshot:enabledFeatureSnapshot,source:'authoritative'})})},
} as CustomerAuthEnv
const state='s'.repeat(43), verifier='v'.repeat(43), nonce='n'.repeat(43), pending='p'.repeat(43), pendingCsrf='q'.repeat(43)

class AuthStore implements CustomerAuthStore {
  flow:(OidcFlowRecord&{stateHash:string;verifierHash:string;used:boolean})|null=null
  flowExpired=false
  claimFailureReason:OidcFlowClaimFailureReason|null=null
  sessions=new Map<string,CustomerSessionRecord>()
  async cleanupExpired(){}
  async createFlow(i:Parameters<CustomerAuthStore['createFlow']>[0]){this.flow={stateHash:i.stateHash,verifierHash:i.verifierHash,
    nonceHash:i.nonceHash,returnPath:i.returnPath,createdAt:i.createdAt,provider:i.provider??'telegram',purpose:i.purpose??'login',
    targetUserId:i.targetUserId??null,pendingIdentityId:i.pendingIdentityId??null,used:false}}
  async claimFlow(a:string,b:string){if(!this.flow||this.flow.used||this.flowExpired||this.claimFailureReason||this.flow.stateHash!==a||this.flow.verifierHash!==b)return null;this.flow.used=true;return this.flow}
  async classifyFlowClaimFailure(){
    if(this.claimFailureReason)return this.claimFailureReason
    if(!this.flow)return 'flow_not_found' as const
    if(this.flow.used)return 'flow_already_consumed' as const
    if(this.flowExpired)return 'flow_expired' as const
    return 'state_verifier_mismatch' as const
  }
  async resolveTelegramIdentity(){return {userId:7,resolution:'existing' as const}}
  async createSession(i:Parameters<CustomerAuthStore['createSession']>[0]){this.sessions.set(i.tokenHash,{userId:i.userId,locale:'ar',csrfHash:i.csrfHash,
    expiresAt:i.expiresAt,destinationCountryCode:'DZ',destinationCountryConfirmed:true})}
  async getSession(h:string){return this.sessions.get(h)??null}
  async revokeSession(h:string){this.sessions.delete(h)}
  async createHandoff(){}
  async claimHandoff(){return null}
}

class IdentityStore implements CustomerIdentityStore {
  known:number|null=null; created=0; createdProvider:IdentityProvider|null=null; conflict=false; state:'active'|'blocked'='active'; attached:Array<[number,VerifiedProviderIdentity]>=[]
  recordedEmails:Array<[string,string]>=[]
  pendingRecord:PendingIdentityRecord|null=null; pendingHash=''; providers:IdentityProvider[]=['telegram']
  async resolveIdentity(){return this.known}
  async accountState(){return this.state}
  async connectedProviders(){return this.providers}
  async attachIdentity(userId:number,identity:VerifiedProviderIdentity){if(this.conflict)throw new Error('identity conflict');this.attached.push([userId,identity]);return 'linked' as const}
  async createPending(i:Parameters<CustomerIdentityStore['createPending']>[0]){this.pendingHash=i.tokenHash;this.pendingRecord={id:'11',provider:i.identity.provider,locale:i.locale,returnPath:i.returnPath,csrfHash:i.csrfHash};return '11'}
  async getPending(hash:string){return hash===this.pendingHash?this.pendingRecord:null}
  async startPendingLink(){return this.pendingRecord}
  async createPendingCustomer(_hash:string,provider:IdentityProvider){this.created++;this.createdProvider=provider;this.pendingRecord=null;return {user_id:91,locale:'ar' as const,return_path:'/app'}}
  async linkPendingToVerified(){return {user_id:7,locale:'ar' as const,return_path:'/app'}}
  async recordVerifiedGoogleEmail(subject:string,email:string){this.recordedEmails.push([subject,email])}
}

describe('Google auth and identity decision HTTP',()=>{
  let auth:AuthStore, identity:IdentityStore, tokens:string[], deps:Partial<GoogleAuthDependencies>
  let warning:ReturnType<typeof vi.spyOn>
  let information:ReturnType<typeof vi.spyOn>
  beforeEach(()=>{auth=new AuthStore();identity=new IdentityStore();tokens=[state,verifier,nonce,pending,pendingCsrf,'t'.repeat(43),'c'.repeat(43)];deps={authStore:auth,identityStore:identity,
    now:()=>now,randomToken:()=>tokens.shift()!,exchangeCode:async()=> 'signed-id-token',verifyToken:async()=>({subject:'google-subject',email:'same@example.test',emailVerified:true})}
    ;(env as CustomerAuthEnv & Record<string, unknown>).IDENTITY_DECISION_BURST_LIMITER=allow
    ;(env as CustomerAuthEnv & Record<string, unknown>).IDENTITY_DECISION_MINUTE_LIMITER=allow
    for (const control of Object.values(enabledFeatureSnapshot.controls) as Array<{enabled:boolean;disabledUntil:string|null}>) {
      control.enabled=true;control.disabledUntil=null
    }
    resetFeatureControlCacheForTest()
    warning=vi.spyOn(console,'warn').mockImplementation(()=>{});information=vi.spyOn(console,'log').mockImplementation(()=>{})})
  afterEach(()=>vi.restoreAllMocks())
  async function start(){return startGoogleWebLogin(new Request(`${origin}/auth/google/start?return_to=/app&locale=ar`),env,deps)}
  async function callback(){return completeGoogleWebLogin(new Request(`${origin}/auth/google/callback?code=once&state=${state}`,
    {headers:{cookie:`${googleAuthCookieNames.flow}=${verifier}`}}),env,deps)}
  function warningPayload(){
    expect(warning).toHaveBeenCalledOnce()
    return JSON.parse(String(warning.mock.calls[0]?.[0])) as Record<string,unknown>
  }

  it('creates a Google PKCE flow and logs a known subject into its canonical user',async()=>{
    identity.known=7
    expect((await start()).status).toBe(302)
    expect(auth.flow).toMatchObject({provider:'google',purpose:'login'})
    const response=await callback(); expect(response.status).toBe(303)
    expect([...auth.sessions.values()][0]?.userId).toBe(7)
    expect(identity.recordedEmails).toEqual([['google-subject','same@example.test']])
    expect(warning).not.toHaveBeenCalled()
    const raw=information.mock.calls.map((call:unknown[])=>String(call[0])).join('\n')
    const events=information.mock.calls.map((call:unknown[])=>JSON.parse(String(call[0])).event)
    expect(events).toEqual(['google_auth_flow_created','google_callback_received','google_callback_flow_claimed'])
    for(const sensitive of [state,verifier,nonce,'once','google-subject','same@example.test'])expect(raw).not.toContain(sensitive)
  })
  it('denies a blocked Google identity without creating a session',async()=>{
    identity.known=7; identity.state='blocked'
    await start()
    const response=await callback()
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${origin}/auth/identity/blocked`)
    expect(auth.sessions.size).toBe(0)
  })

  it('records only provider-verified email and never exposes it in the callback response',async()=>{
    await start()
    const response=await callback()
    expect(identity.recordedEmails).toEqual([['google-subject','same@example.test']])
    expect(await response.text()).not.toContain('same@example.test')

    auth=new AuthStore();identity=new IdentityStore();deps.authStore=auth;deps.identityStore=identity
    deps.verifyToken=async()=>({subject:'google-subject',email:'unverified@example.test',emailVerified:false})
    tokens=[state,verifier,nonce,pending,pendingCsrf,'t'.repeat(43),'c'.repeat(43)]
    await start();await callback()
    expect(identity.recordedEmails).toEqual([])
  })

  it('blocks a new Google OAuth start before flow creation when Google sign-in is disabled',async()=>{
    enabledFeatureSnapshot.controls.GOOGLE_SIGN_IN.enabled=false
    const response=await start()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({error:'feature_temporarily_unavailable'})
    expect(auth.flow).toBeNull()
  })

  it('allows an existing identity callback but blocks only new canonical account creation',async()=>{
    identity.known=7
    await start();enabledFeatureSnapshot.controls.NEW_ACCOUNT_CREATION.enabled=false;resetFeatureControlCacheForTest()
    expect((await callback()).status).toBe(303)
    expect(auth.sessions.size).toBe(1)

    auth=new AuthStore();identity=new IdentityStore();deps.authStore=auth;deps.identityStore=identity
    tokens=[state,verifier,nonce,pending,pendingCsrf,'t'.repeat(43),'c'.repeat(43)]
    resetFeatureControlCacheForTest();await start();await callback()
    const response=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/decision`,{method:'POST',headers:{origin,
      'content-type':'application/json','x-csrf-token':pendingCsrf,cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`},body:JSON.stringify({action:'create_new'})}),env,deps)
    expect(response.status).toBe(503)
    expect(identity.created).toBe(0)
    expect(identity.pendingRecord).not.toBeNull()
  })

  it('blocks Google identity-link starts without affecting ordinary login starts',async()=>{
    enabledFeatureSnapshot.controls.IDENTITY_LINKING.enabled=false
    const existing='u'.repeat(43)
    auth.sessions.set(await sha256Base64Url(existing),{userId:73,locale:'fr',csrfHash:await sha256Base64Url('z'.repeat(43)),
      expiresAt:new Date(now.getTime()+60_000),destinationCountryCode:'FR',destinationCountryConfirmed:true})
    const linked=await startGoogleWebLogin(new Request(`${origin}/auth/google/start?intent=connect`,{
      headers:{cookie:`${customerAuthCookieNames.session}=${existing}`},
    }),env,deps)
    expect(linked.status).toBe(503)
    expect(auth.flow).toBeNull()
    expect((await start()).status).toBe(302)
  })

  it.each([
    ['provider_error',`?error=access_denied&code=sensitive-code&state=${state}`,true],
    ['missing_code',`?state=${state}`,true],
    ['oversized_code',`?code=${'x'.repeat(4097)}&state=${state}`,true],
    ['missing_state','?code=sensitive-code',true],
    ['invalid_state_format','?code=sensitive-code&state=bad',true],
    ['missing_or_invalid_flow_cookie',`?code=sensitive-code&state=${state}`,false],
  ] as const)('logs safe %s diagnostics without changing invalid callback behavior',async(reason,query,withCookie)=>{
    const sensitiveCode='sensitive-code', sensitiveSubject='google-subject', sensitiveEmail='same@example.test'
    const request=new Request(`${origin}/auth/google/callback${query}`,{headers:{
      ...(withCookie?{cookie:`${googleAuthCookieNames.flow}=${verifier}`}:{ }),
      'cf-ray':'safe-ray-id',
    }})
    const response=await completeGoogleWebLogin(request,env,deps)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({error:'invalid_login_callback'})
    expect(identity.created).toBe(0);expect(identity.pendingRecord).toBeNull();expect(auth.sessions.size).toBe(0)
    const raw=String(warning.mock.calls[0]?.[0]);const payload=warningPayload()
    expect(payload).toMatchObject({event:'google_callback_rejected',reason,route_category:'google_callback',
      http_status:400,flow_cookie_present:withCookie})
    expect(payload).not.toHaveProperty('ray_id')
    for(const sensitive of [sensitiveCode,state,verifier,nonce,sensitiveSubject,sensitiveEmail])expect(raw).not.toContain(sensitive)
  })

  it.each([
    ['no matching flow','missing','flow_not_found'],
    ['expired flow','expired','flow_expired'],
    ['consumed flow','consumed','flow_already_consumed'],
    ['state/verifier mismatch','mismatch','state_verifier_mismatch'],
    ['cookie overwritten by a newer flow','overwritten','flow_cookie_overwritten'],
  ] as const)('classifies post-claim diagnostics for %s',async(_scenario,setup,reason)=>{
    if(setup!=='missing')await start()
    if(setup==='expired')auth.flowExpired=true
    if(setup==='consumed')auth.flow!.used=true
    if(setup==='mismatch')auth.claimFailureReason='state_verifier_mismatch'
    if(setup==='overwritten')auth.claimFailureReason='flow_cookie_overwritten'
    const response=await callback()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({error:'invalid_or_expired_login'})
    expect(warningPayload()).toMatchObject({event:'google_callback_rejected',reason,
      code_present:true,state_present:true,flow_cookie_present:true,http_status:400})
    expect(identity.created).toBe(0);expect(identity.pendingRecord).toBeNull();expect(auth.sessions.size).toBe(0)
  })

  it('logs provider_mismatch without changing fail-closed behavior',async()=>{
    await start();auth.flow!.provider='telegram'
    const response=await callback()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({error:'invalid_or_expired_login'})
    expect(warningPayload()).toMatchObject({event:'google_callback_rejected',reason:'provider_mismatch'})
    expect(identity.created).toBe(0);expect(identity.pendingRecord).toBeNull();expect(auth.sessions.size).toBe(0)
  })

  it('keeps an unknown Google identity pending without creating a user',async()=>{
    await start(); const response=await callback()
    expect(response.status).toBe(303); expect(response.headers.get('location')).toBe(`${origin}/auth/identity/decision`)
    expect(identity.created).toBe(0); expect(identity.pendingHash).toBe(await sha256Base64Url(pending))
    expect(response.headers.get('set-cookie')).not.toContain('google-subject')
    expect(response.headers.get('set-cookie')).not.toContain('same@example.test')
  })

  it('creates exactly one canonical customer only after explicit new-account confirmation',async()=>{
    await start(); await callback()
    tokens=['t'.repeat(43),'c'.repeat(43)]
    const response=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/decision`,{method:'POST',headers:{origin,
      'content-type':'application/json','x-csrf-token':pendingCsrf,cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`},body:JSON.stringify({action:'create_new'})}),env,deps)
    expect(response.status).toBe(200);expect(identity.created).toBe(1)
    expect(await response.json()).toEqual({location:`${origin}/auth/onboarding/country`,accountCreated:true})
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    const cookies = response.headers.getSetCookie().join('\n')
    expect(cookies).toContain(customerAuthCookieNames.session)
    expect(cookies).toContain(customerAuthCookieNames.csrf)
    expect([...auth.sessions.values()][0]?.userId).toBe(91)
    const replay = await postPendingIdentityDecision(new Request(`${origin}/auth/identity/decision`, { method:'POST',
      headers:{origin,'content-type':'application/json','x-csrf-token':pendingCsrf,
        cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`},
      body:JSON.stringify({action:'create_new'}) }), env, deps)
    expect(replay.status).toBe(403)
    expect(identity.created).toBe(1)
  })

  it('never labels an existing identity login or relogin as a new registration',async()=>{
    identity.known=7
    await start()
    const first=await callback()
    expect(first.status).toBe(303)
    expect(first.headers.get('location')).toBe(`${origin}/app`)
    // Revoke the prior session, as logout does, then authenticate again.
    const previousSessionHash=[...auth.sessions.keys()][0]!
    await auth.revokeSession(previousSessionHash)
    tokens=[state,verifier,nonce,'t'.repeat(43),'c'.repeat(43)]
    await start()
    const second=await callback()
    expect(second.status).toBe(303)
    expect(second.headers.get('location')).toBe(`${origin}/app`)
    expect(identity.created).toBe(0)
  })

  it('does not return a registration marker when account creation fails',async()=>{
    await start(); await callback()
    vi.spyOn(identity,'createPendingCustomer').mockRejectedValueOnce(new Error('storage unavailable'))
    const response=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/decision`,{
      method:'POST',headers:{origin,'content-type':'application/json','x-csrf-token':pendingCsrf,
        cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`},
      body:JSON.stringify({action:'create_new'})}),env,deps)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({error:'identity_conflict'})
    expect(auth.sessions.size).toBe(0)
    expect(identity.created).toBe(0)
  })

  it('caps decision bodies and rate-limits before consuming pending identity state',async()=>{
    await start(); await callback()
    const getPending=vi.spyOn(identity,'getPending')
    const headers={origin,'content-type':'application/json','content-length':'1025','x-csrf-token':pendingCsrf,
      cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`}
    const oversized=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/decision`,{
      method:'POST',headers,body:'{}'}),env,deps)
    expect(oversized.status).toBe(413);expect(getPending).not.toHaveBeenCalled();expect(identity.created).toBe(0)

    ;(env as CustomerAuthEnv & Record<string, unknown>).IDENTITY_DECISION_BURST_LIMITER={limit:async()=>({success:false})}
    const denied=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/decision`,{method:'POST',headers:{origin,
      'content-type':'application/json','x-csrf-token':pendingCsrf,cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`},body:JSON.stringify({action:'create_new'})}),env,deps)
    expect(denied.status).toBe(429);expect(identity.created).toBe(0);expect(identity.pendingRecord).not.toBeNull();expect(auth.sessions.size).toBe(0)
  })

  it('rejects replay/state mismatch and never links by email',async()=>{
    await start(); expect((await callback()).status).toBe(303); expect((await callback()).status).toBe(400)
    expect(identity.known).toBeNull(); expect(identity.attached).toEqual([])
  })

  it('supports the reverse Telegram-first decision without creating a temporary customer',async()=>{
    identity.pendingHash=await sha256Base64Url(pending)
    identity.pendingRecord={id:'22',provider:'telegram',locale:'ar',returnPath:'/app',csrfHash:await sha256Base64Url(pendingCsrf)}
    const headers={origin,'content-type':'application/json','x-csrf-token':pendingCsrf,
      cookie:`${googleAuthCookieNames.pending}=${pending}; ${googleAuthCookieNames.pendingCsrf}=${pendingCsrf}`}
    const link=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/telegram-decision`,{
      method:'POST',headers,body:JSON.stringify({action:'link_existing'})}),env,deps)
    expect(link.status).toBe(200)
    expect(await link.json()).toEqual({location:'/auth/google/start?intent=link_pending'})
    expect(identity.created).toBe(0)
    const create=await postPendingIdentityDecision(new Request(`${origin}/auth/identity/telegram-decision`,{
      method:'POST',headers,body:JSON.stringify({action:'create_new'})}),env,deps)
    expect(create.status).toBe(200)
    expect(await create.json()).toEqual({location:`${origin}/auth/onboarding/country`,accountCreated:true})
    expect(identity.createdProvider).toBe('telegram')
  })

  it('starts reverse linking from the HttpOnly pending cookie without putting the token in the Google redirect',async()=>{
    identity.pendingRecord={id:'22',provider:'telegram',locale:'fr',returnPath:'/app/account'}
    tokens=[state,verifier,nonce]
    const response=await startGoogleWebLogin(new Request(`${origin}/auth/google/start?intent=link_pending`,{
      headers:{cookie:`${googleAuthCookieNames.pending}=${pending}`},
    }),env,deps)
    expect(response.status).toBe(302)
    expect(auth.flow).toMatchObject({provider:'google',purpose:'link_pending',pendingIdentityId:'22',returnPath:'/app/account'})
    expect(response.headers.get('location')).not.toContain(pending)
  })

  it('connects Google to the authenticated canonical customer and fails closed on ownership conflict',async()=>{
    const existing='u'.repeat(43)
    auth.sessions.set(await sha256Base64Url(existing),{userId:73,locale:'fr',csrfHash:await sha256Base64Url('z'.repeat(43)),
      expiresAt:new Date(now.getTime()+60_000),destinationCountryCode:'FR',destinationCountryConfirmed:true})
    tokens=[state,verifier,nonce,'t'.repeat(43),'c'.repeat(43)]
    const started=await startGoogleWebLogin(new Request(`${origin}/auth/google/start?intent=connect`,{
      headers:{cookie:`${customerAuthCookieNames.session}=${existing}`},
    }),env,deps)
    expect(started.status).toBe(302)
    expect(auth.flow).toMatchObject({purpose:'link_session',targetUserId:73})
    expect((await callback()).status).toBe(303)
    expect(identity.attached).toEqual([[73,{provider:'google',subject:'google-subject'}]])

    auth.flow=null; identity.conflict=true; tokens=[state,verifier,nonce]
    await startGoogleWebLogin(new Request(`${origin}/auth/google/start?intent=connect`,{
      headers:{cookie:`${customerAuthCookieNames.session}=${'t'.repeat(43)}`},
    }),env,deps)
    const conflict=await callback()
    expect(conflict.status).toBe(303)
    expect(conflict.headers.get('location')).toBe(`${origin}/auth/identity/conflict`)
  })

  it('returns only provider connection booleans for the session customer',async()=>{
    const existing='w'.repeat(43)
    auth.sessions.set(await sha256Base64Url(existing),{userId:73,locale:'ar',csrfHash:'safe',
      expiresAt:new Date(now.getTime()+60_000),destinationCountryCode:'DZ',destinationCountryConfirmed:true})
    identity.providers=['telegram','google']
    const response=await getConnectedProviders(new Request(`${origin}/api/customer/sign-in-methods`,{
      headers:{cookie:`${customerAuthCookieNames.session}=${existing}`},
    }),env,deps)
    expect(await response.json()).toEqual({telegram:true,google:true})
  })
})
