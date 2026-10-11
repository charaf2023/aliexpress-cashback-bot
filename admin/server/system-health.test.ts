import { describe,expect,it } from 'vitest'
import { deriveSystemHealth, type RuntimeHealthSnapshot } from './system-health'
import type { OperationsFacts } from './operations-health'

const now=Date.parse('2026-10-11T12:00:00.000Z')
const facts=(overrides:Partial<OperationsFacts>={}):OperationsFacts=>({
  jobs:[
    {jobType:'payment_discovery',status:'succeeded',completedAt:'2026-10-11T11:55:00.000Z',lastSuccessAt:'2026-10-11T11:55:00.000Z',durationMs:100,errorCategory:null,resultCounts:null},
    {jobType:'lifecycle',status:'succeeded',completedAt:'2026-10-11T11:07:00.000Z',lastSuccessAt:'2026-10-11T11:07:00.000Z',durationMs:100,errorCategory:null,resultCounts:null},
    {jobType:'invalid',status:'succeeded',completedAt:'2026-10-11T03:23:00.000Z',lastSuccessAt:'2026-10-11T03:23:00.000Z',durationMs:100,errorCategory:null,resultCounts:null},
  ],recentJobFailures:0,overlappingRuns24h:0,providerStaleOrders:0,ordersNeedingReview:0,manuallyResyncedOrders24h:0,
  notifications:{pending:0,sending:0,failed:0,unacknowledgedFailed:0,oldestUnresolvedAt:null},
  funding:{eligibleItems:0,staleDrafts:0,blockedDrafts:0,oldestWaitingAt:null},
  withdrawals:{requested:0,processing:0,oldestRequestedAt:null,oldestProcessingAt:null,failedEffectiveAllocations:0,activeReplacementRequests:0},
  conflicts:{open:0,acknowledged:0,oldestOpenAt:null,recent:0},...overrides,
})
const runtime=(overrides:Partial<RuntimeHealthSnapshot>={}):RuntimeHealthSnapshot=>({
  generatedAt:'2026-10-11T12:00:00.000Z',featureControls:{source:'authoritative',unavailable:false,disabledCount:0,pendingExpiryCount:0},
  emergencyOverrides:['CUSTOMER_MUTATIONS','SHOP','ORDER_CLAIMS','WITHDRAWALS','PROVIDER_SYNC'].map(s=>({name:`EMERGENCY_DISABLE_${s}`,enabled:false,valid:true})),
  provider:{available:true,rateLimits:0,exhaustedRetries:0,rejectedOverload:0},supportDelivery:{pending:0,sending:0,failed:0,manualReview:0,oldestUnresolvedAt:null},...overrides,
})
const status=(items:ReturnType<typeof deriveSystemHealth>,id:string)=>items.find(item=>item.id===id)?.status

describe('System Health evidence rules',()=>{
  it('derives operational scheduled/database/support health but leaves unsupported Main/auth signals unknown',()=>{
    const items=deriveSystemHealth(facts(),runtime(),now)
    expect(status(items,'database')).toBe('operational')
    expect(status(items,'payment_discovery')).toBe('operational')
    expect(status(items,'support_delivery')).toBe('operational')
    expect(status(items,'website')).toBe('unknown')
    expect(status(items,'authentication')).toBe('unknown')
  })
  it('distinguishes disabled and lease-busy from failure',()=>{
    const jobs=facts().jobs.map(job=>job.jobType==='payment_discovery'?{...job,status:'skipped_disabled'}:job)
    expect(status(deriveSystemHealth(facts({jobs}),runtime(),now),'payment_discovery')).toBe('disabled')
    const busy=facts().jobs.map(job=>job.jobType==='payment_discovery'?{...job,status:'lease_busy'}:job)
    expect(status(deriveSystemHealth(facts({jobs:busy}),runtime(),now),'payment_discovery')).toBe('operational')
  })
  it('marks repeated/stale job failures and delivery ambiguity as incidents',()=>{
    const items=deriveSystemHealth(facts({recentJobFailures:3}),runtime({supportDelivery:{pending:0,sending:0,failed:0,manualReview:1,oldestUnresolvedAt:'2026-10-11T11:00:00.000Z'}}),now)
    expect(status(items,'payment_discovery')).toBe('incident')
    expect(status(items,'aliexpress')).toBe('incident')
    expect(status(items,'support_delivery')).toBe('incident')
  })
  it('treats a coordinator diagnostic failure as a provider incident without probing AliExpress',()=>{
    const items=deriveSystemHealth(facts(),runtime({provider:{available:false,rateLimits:0,exhaustedRetries:0,rejectedOverload:0}}),now)
    expect(status(items,'aliexpress')).toBe('incident')
    expect(items.find(item=>item.id==='aliexpress')?.reason).toContain('coordinator')
  })
  it('shows hard emergency and malformed configuration without changing data',()=>{
    const emergency=runtime({emergencyOverrides:[{name:'EMERGENCY_DISABLE_PROVIDER_SYNC',enabled:true,valid:true},{name:'EMERGENCY_DISABLE_WITHDRAWALS',enabled:true,valid:true}]})
    const items=deriveSystemHealth(facts(),emergency,now)
    expect(status(items,'aliexpress')).toBe('disabled')
    expect(status(items,'withdrawals')).toBe('disabled')
    const malformed=runtime({emergencyOverrides:[{name:'EMERGENCY_DISABLE_SHOP',enabled:true,valid:false}]})
    expect(status(deriveSystemHealth(facts(),malformed,now),'system_controls')).toBe('incident')
  })
  it('degrades on last-known-good and incidents on unavailable control snapshots',()=>{
    expect(status(deriveSystemHealth(facts(),runtime({featureControls:{source:'last_known_good',unavailable:false,disabledCount:0,pendingExpiryCount:0}}),now),'system_controls')).toBe('degraded')
    expect(status(deriveSystemHealth(facts(),runtime({featureControls:{source:'fail_policy',unavailable:true,disabledCount:0,pendingExpiryCount:0}}),now),'system_controls')).toBe('incident')
  })
})
