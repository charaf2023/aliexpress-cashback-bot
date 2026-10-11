import { describe, expect, it, vi } from 'vitest'
import { emergencyOverrideForFeature, parseEmergencyOverride, readEmergencyOverrides } from './emergency-overrides'
import { checkFeatureControl, resetFeatureControlCacheForTest } from './service'

describe('hard emergency feature-control overrides',()=>{
  it('uses strict parsing with missing/exact false off, exact true on, and malformed fail-safe on',()=>{
    expect(parseEmergencyOverride(undefined)).toEqual({enabled:false,valid:true})
    expect(parseEmergencyOverride('false')).toEqual({enabled:false,valid:true})
    expect(parseEmergencyOverride('true')).toEqual({enabled:true,valid:true})
    for(const value of ['TRUE','false ','0','yes',''])expect(parseEmergencyOverride(value)).toEqual({enabled:true,valid:false})
  })

  it('maps only the approved disable scopes',()=>{
    expect(emergencyOverrideForFeature('SHOP_LINK_GENERATION',{EMERGENCY_DISABLE_SHOP:'true'})?.name).toBe('EMERGENCY_DISABLE_SHOP')
    expect(emergencyOverrideForFeature('ORDER_CLAIM_SUBMISSION',{EMERGENCY_DISABLE_ORDER_CLAIMS:'true'})?.name).toBe('EMERGENCY_DISABLE_ORDER_CLAIMS')
    expect(emergencyOverrideForFeature('WITHDRAWAL_SUBMISSION',{EMERGENCY_DISABLE_WITHDRAWALS:'true'})?.name).toBe('EMERGENCY_DISABLE_WITHDRAWALS')
    expect(emergencyOverrideForFeature('PAYOUT_DESTINATION_REPLACEMENT',{EMERGENCY_DISABLE_WITHDRAWALS:'true'})).toBeNull()
    expect(emergencyOverrideForFeature('SINGLE_ORDER_RECHECK',{EMERGENCY_DISABLE_PROVIDER_SYNC:'true'})?.name).toBe('EMERGENCY_DISABLE_PROVIDER_SYNC')
    expect(emergencyOverrideForFeature('SCHEDULED_INVALID_RECONCILIATION',{EMERGENCY_DISABLE_PROVIDER_SYNC:'true'})?.name).toBe('EMERGENCY_DISABLE_PROVIDER_SYNC')
    expect(emergencyOverrideForFeature('GOOGLE_SIGN_IN',{EMERGENCY_DISABLE_CUSTOMER_MUTATIONS:'true'})).toBeNull()
  })

  it('blocks before coordinator access and never force-enables a runtime disable',async()=>{
    resetFeatureControlCacheForTest()
    const getByName=vi.fn()
    const emergency=await checkFeatureControl('SHOP_LINK_GENERATION',{FEATURE_CONTROL_COORDINATOR:{getByName} as never,EMERGENCY_DISABLE_SHOP:'true'},'shop')
    expect(emergency).toMatchObject({enabled:false,effectiveSource:'emergency_override',emergencyOverride:'EMERGENCY_DISABLE_SHOP'})
    expect(getByName).not.toHaveBeenCalled()
    resetFeatureControlCacheForTest()
    const snapshot={loadedAt:Date.now(),controls:Object.fromEntries((await import('./registry')).FEATURE_CONTROL_IDS.map(id=>[id,{featureId:id,enabled:id!=='SHOP_LINK_GENERATION',version:1,changedAt:new Date().toISOString(),disabledUntil:null,operatorSubject:'x',operatorEmail:null,operatorRole:'system',reason:'test',incidentReference:null,transitionSource:'system'}]))}
    const runtime=await checkFeatureControl('SHOP_LINK_GENERATION',{FEATURE_CONTROL_COORDINATOR:{getByName:()=>({getSnapshot:async()=>({snapshot,source:'authoritative'})})} as never,EMERGENCY_DISABLE_SHOP:'false'},'shop')
    expect(runtime.enabled).toBe(false)
    expect(runtime.effectiveSource).toBe('authoritative')
  })

  it('returns only safe names and state for Admin visibility',()=>{
    expect(readEmergencyOverrides({EMERGENCY_DISABLE_WITHDRAWALS:'true'})).toHaveLength(5)
    expect(readEmergencyOverrides({EMERGENCY_DISABLE_WITHDRAWALS:'true'}).find(x=>x.name==='EMERGENCY_DISABLE_WITHDRAWALS')).toEqual({name:'EMERGENCY_DISABLE_WITHDRAWALS',enabled:true,valid:true})
  })
})
