export type HealthLevel = 'healthy' | 'warning' | 'critical' | 'unknown'

export interface OperationsFacts {
  jobs: { jobType: string; status: string; completedAt: string; lastSuccessAt:string|null; durationMs: number; errorCategory: string | null; resultCounts: { ordersFetched:number; ordersUpserted:number; cashbackCreated:number; cashbackSettled:number; cashbackCancelled:number; cashbackReversed:number } | null }[]
  recentJobFailures: number
  overlappingRuns24h: number
  providerStaleOrders: number
  ordersNeedingReview: number
  manuallyResyncedOrders24h:number
  notifications: { pending: number; sending: number; failed: number; unacknowledgedFailed: number; oldestUnresolvedAt: string | null }
  funding: { eligibleItems: number; staleDrafts: number; blockedDrafts: number; oldestWaitingAt: string | null }
  withdrawals: { requested: number; processing: number; oldestRequestedAt:string|null; oldestProcessingAt: string | null; failedEffectiveAllocations: number; activeReplacementRequests: number }
  conflicts: { open: number; acknowledged: number; oldestOpenAt: string | null; recent: number }
}

export function operationalAgeHours(timestamp: string | null, now: number): number | null {
  if (timestamp === null) return null
  const parsed = Date.parse(timestamp)
  return Number.isFinite(parsed) ? Math.max(0, (now - parsed) / 3_600_000) : null
}

function jobHealth(jobType: string, completedAt: string | null | undefined, lastStatus:string, durationMs:number, recentFailures: number, now: number): HealthLevel {
  if (recentFailures >= 3) return 'critical'
  if (lastStatus === 'skipped_disabled' || lastStatus === 'lease_busy') return 'healthy'
  if (!completedAt) return 'critical'
  const age = operationalAgeHours(completedAt, now)
  const maximumHours = jobType === 'payment_discovery' ? 0.25 : jobType === 'lifecycle' ? 2 : 26
  if (age === null || age > maximumHours) return 'critical'
  const expectedDurationMs=jobType==='payment_discovery'?8*60_000:jobType==='lifecycle'?45*60_000:18*60*60_000
  if (age > maximumHours * 0.75 || recentFailures > 0 || lastStatus==='failed' || durationMs>expectedDurationMs) return 'warning'
  return 'healthy'
}

export function deriveOperationsHealth(facts: OperationsFacts, now = Date.now()) {
  const latestByType = new Map(facts.jobs.map((job) => [job.jobType, job]))
  const jobs = ['payment_discovery', 'lifecycle', 'invalid'].map((jobType) => {
    const latest = latestByType.get(jobType)
    return {
      jobType,
      status: latest ? jobHealth(jobType, latest.lastSuccessAt, latest.status, latest.durationMs, facts.recentJobFailures, now) : 'critical' as HealthLevel,
      lastRunAt: latest?.completedAt ?? null,
      lastSuccessAt:latest?.lastSuccessAt??null,
      lastRunStatus: latest?.status ?? 'never_recorded',
      durationMs: latest?.durationMs ?? null,
      errorCategory: latest?.errorCategory ?? null,
      resultCounts: latest?.resultCounts ?? null,
    }
  })
  const notificationAge = operationalAgeHours(facts.notifications.oldestUnresolvedAt, now)
  const fundingAge = operationalAgeHours(facts.funding.oldestWaitingAt, now)
  const processingAge = operationalAgeHours(facts.withdrawals.oldestProcessingAt, now)
  const requestedAge=operationalAgeHours(facts.withdrawals.oldestRequestedAt,now)
  const conflictAge = operationalAgeHours(facts.conflicts.oldestOpenAt, now)
  const providerBurst = facts.recentJobFailures >= 3
  const health: Record<string, HealthLevel> = {
    orders: providerBurst || facts.ordersNeedingReview > 0 ? 'warning' : facts.providerStaleOrders > 0 ? 'warning' : 'healthy',
    notifications: facts.notifications.unacknowledgedFailed > 0 || facts.notifications.pending + facts.notifications.sending > 25 || (notificationAge ?? 0) > 1 ? 'warning' : 'healthy',
    funding: facts.funding.staleDrafts > 0 || facts.funding.blockedDrafts > 0 || (fundingAge ?? 0) > 30 * 24 ? 'warning' : 'healthy',
    withdrawals: (processingAge ?? 0) > 168 ? 'critical' : facts.withdrawals.failedEffectiveAllocations > 0 || (processingAge ?? 0) > 24 || (requestedAge??0)>24 ? 'warning' : 'healthy',
    reconciliation: (conflictAge ?? 0) > 72 ? 'critical' : facts.conflicts.open + facts.conflicts.acknowledged > 0 ? 'warning' : 'healthy',
    database: 'healthy',
    adminWorker: 'healthy',
    botWorker: 'unknown',
  }
  if (jobs.some((job) => job.status === 'critical')) health.scheduledJobs = 'critical'
  else if (facts.overlappingRuns24h >= 3) health.scheduledJobs = 'warning'
  else if (jobs.some((job) => job.status === 'warning')) health.scheduledJobs = 'warning'
  else health.scheduledJobs = 'healthy'
  return {
    generatedAt: new Date(now).toISOString(),
    thresholds: {
      discoveryMaxMinutes: 15, lifecycleMaxHours: 2, invalidMaxHours: 26,
      repeatedJobFailuresCritical: 3, notificationBacklogWarning: 25,
      repeatedSameJobOverlapsWarning: 3,
      notificationOldestWarningHours: 1, fundingStaleDraftDays: 7,
      fundingOldestWaitingWarningDays: 30, withdrawalWarningHours: 24,
      withdrawalCriticalHours: 168, conflictWarningHours: 72,
    },
    health,
    jobs,
    facts,
    notes: {
      database: 'Healthy means the protected dashboard completed its bounded database reads.',
      adminWorker: 'Healthy means this authenticated Admin request completed.',
      botWorker: 'Not probed from Admin; verify /health and runtime errors in Cloudflare Workers Logs.',
      noAutomation: 'All statuses are advisory. Monitoring never changes business or financial state.',
    },
  }
}
