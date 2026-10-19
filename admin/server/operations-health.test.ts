import { describe, expect, it } from 'vitest'
import { deriveOperationsHealth, type OperationsFacts } from './operations-health'
import { EXCEPTION_THRESHOLDS } from './exception-thresholds'

const now=Date.parse('2026-10-01T12:00:00.000Z')
const facts:OperationsFacts={
  jobs:[
    {jobType:'payment_discovery',status:'succeeded',completedAt:'2026-10-01T11:55:00.000Z',lastSuccessAt:'2026-10-01T11:55:00.000Z',durationMs:1200,errorCategory:null,resultCounts:null},
    {jobType:'lifecycle',status:'succeeded',completedAt:'2026-10-01T11:10:00.000Z',lastSuccessAt:'2026-10-01T11:10:00.000Z',durationMs:1300,errorCategory:null,resultCounts:null},
    {jobType:'invalid',status:'succeeded',completedAt:'2026-09-30T20:00:00.000Z',lastSuccessAt:'2026-09-30T20:00:00.000Z',durationMs:1400,errorCategory:null,resultCounts:null},
  ],recentJobFailures:0,overlappingRuns24h:0,providerStaleOrders:0,ordersNeedingReview:0,manuallyResyncedOrders24h:0,
  notifications:{pending:0,sending:0,failed:0,unacknowledgedFailed:0,oldestUnresolvedAt:null},
  funding:{eligibleItems:0,staleDrafts:0,blockedDrafts:0,oldestWaitingAt:null},
  withdrawals:{requested:0,processing:0,oldestRequestedAt:null,oldestProcessingAt:null,failedEffectiveAllocations:0,activeReplacementRequests:0},
  conflicts:{open:0,acknowledged:0,oldestOpenAt:null,recent:0},
}

describe('operations health rules',()=>{
  it('reports healthy job and business areas with fresh evidence',()=>{
    const health=deriveOperationsHealth(facts,now)
    expect(health.health).toMatchObject({orders:'healthy',notifications:'healthy',funding:'healthy',withdrawals:'healthy',reconciliation:'healthy',scheduledJobs:'healthy',database:'healthy',adminWorker:'healthy',botWorker:'unknown'})
  })
  it('marks missing or overdue schedules critical',()=>{
    const stale={...facts,jobs:facts.jobs.filter(job=>job.jobType!=='payment_discovery')}
    expect(deriveOperationsHealth(stale,now).health.scheduledJobs).toBe('critical')
  })
  it.each([
    {jobType:'payment_discovery',normalMinutes:30,warningMinutes:35,criticalMinutes:45},
    {jobType:'lifecycle',normalMinutes:180,warningMinutes:195,criticalMinutes:240},
    {jobType:'invalid',normalMinutes:1440,warningMinutes:1500,criticalMinutes:1620},
  ])('keeps $jobType healthy between runs and surfaces missed runs',({jobType,normalMinutes,warningMinutes,criticalMinutes})=>{
    const key=jobType as keyof typeof EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds
    expect(EXCEPTION_THRESHOLDS.scheduledJobWarningWindowSeconds[key]).toBe(warningMinutes*60)
    expect(EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds[key]).toBe(criticalMinutes*60)
    const statusAt=(ageMinutes:number)=>{
      const timestamp=new Date(now-ageMinutes*60_000).toISOString()
      const jobs=facts.jobs.map(job=>job.jobType===jobType
        ? {...job,completedAt:timestamp,lastSuccessAt:timestamp} : job)
      return deriveOperationsHealth({...facts,jobs},now).jobs.find(job=>job.jobType===jobType)?.status
    }
    expect(statusAt(normalMinutes)).toBe('healthy')
    expect(statusAt(warningMinutes)).toBe('healthy')
    expect(statusAt(warningMinutes+1)).toBe('warning')
    expect(statusAt(criticalMinutes)).toBe('warning')
    expect(statusAt(criticalMinutes+1)).toBe('critical')
  })
  it('warns on repeated job/provider issues, notification backlog, stale draft, stuck withdrawal and old conflict',()=>{
    const stressed:OperationsFacts={...facts,recentJobFailures:3,providerStaleOrders:1,
      notifications:{pending:26,sending:0,failed:2,unacknowledgedFailed:2,oldestUnresolvedAt:'2026-10-01T09:00:00Z'},
      funding:{eligibleItems:2,staleDrafts:1,blockedDrafts:1,oldestWaitingAt:'2026-08-01T00:00:00Z'},
      withdrawals:{requested:0,processing:1,oldestRequestedAt:null,oldestProcessingAt:'2026-09-30T00:00:00Z',failedEffectiveAllocations:1,activeReplacementRequests:1},
      conflicts:{open:1,acknowledged:1,oldestOpenAt:'2026-09-25T00:00:00Z',recent:1}}
    const health=deriveOperationsHealth(stressed,now)
    expect(health.health).toMatchObject({orders:'warning',notifications:'warning',funding:'warning',withdrawals:'warning',reconciliation:'critical',scheduledJobs:'critical'})
  })
  it('does not treat acknowledged notification failures as unresolved backlog',()=>{
    const acknowledged={...facts,notifications:{pending:0,sending:0,failed:9,unacknowledgedFailed:0,oldestUnresolvedAt:null}}
    expect(deriveOperationsHealth(acknowledged,now).health.notifications).toBe('healthy')
  })
  it('warns when same-type scheduled runs overlap unusually often',()=>{
    expect(deriveOperationsHealth({...facts,overlappingRuns24h:3},now).health.scheduledJobs).toBe('warning')
  })
  it.each(['skipped_disabled','lease_busy'])('distinguishes intentional %s outcomes from failures',status=>{
    const jobs=facts.jobs.map(job=>job.jobType==='payment_discovery'
      ? {...job,status,lastSuccessAt:'2026-09-01T00:00:00.000Z'} : job)
    const result=deriveOperationsHealth({...facts,jobs},now)
    expect(result.jobs.find(job=>job.jobType==='payment_discovery')).toMatchObject({lastRunStatus:status,status:'healthy'})
    expect(result.health.scheduledJobs).toBe('healthy')
  })
})
