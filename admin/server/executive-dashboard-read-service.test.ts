import { describe, expect, it } from 'vitest'
import type { AdminActor } from './action-security'
import {
  ExecutiveDashboardUnavailableError,
  authorizedExecutiveSections,
  compareExactDecimals,
  getExecutiveDashboardFoundation,
  isAggregateSafePayload,
  orchestrateExecutiveSections,
  parseExecutiveDashboardRequest,
  resolveExecutivePeriod,
  type ExecutiveSectionReaders,
} from './executive-dashboard-read-service'

const owner: AdminActor = { subject: 'owner', email: null, roles: ['owner'], authenticatedAt: null }
const finance: AdminActor = { subject: 'finance', email: null, roles: ['finance'], authenticatedAt: null }
const operations: AdminActor = { subject: 'operations', email: null, roles: ['operations'], authenticatedAt: null }
const now = new Date('2026-10-14T15:30:45.250Z')

describe('executive dashboard request and period foundation', () => {
  it('accepts only approved presets, an optional uppercase currency, and no extra fields', () => {
    expect(parseExecutiveDashboardRequest(new URL('https://admin.test/?preset=today&currency=USD'))).toEqual({ preset: 'today', currency: 'USD' })
    expect(parseExecutiveDashboardRequest(new URL('https://admin.test/'))).toEqual({ preset: 'last_30_days', currency: null })
    expect(parseExecutiveDashboardRequest(new URL('https://admin.test/?preset=custom'))).toBeNull()
    expect(parseExecutiveDashboardRequest(new URL('https://admin.test/?preset=today&currency=usd'))).toBeNull()
    expect(parseExecutiveDashboardRequest(new URL('https://admin.test/?preset=today&preset=this_year'))).toBeNull()
    expect(parseExecutiveDashboardRequest(new URL('https://admin.test/?preset=today&groupBy=drop_table'))).toBeNull()
  })

  it.each([
    ['today', 'CALENDAR', '2026-10-14T00:00:00.000Z', '2026-10-14T15:30:45.250Z', '2026-10-13T00:00:00.000Z', '2026-10-13T15:30:45.250Z'],
    ['yesterday', 'CALENDAR', '2026-10-13T00:00:00.000Z', '2026-10-14T00:00:00.000Z', '2026-10-12T00:00:00.000Z', '2026-10-13T00:00:00.000Z'],
    ['last_7_days', 'ROLLING', '2026-10-07T15:30:45.250Z', '2026-10-14T15:30:45.250Z', '2026-09-30T15:30:45.250Z', '2026-10-07T15:30:45.250Z'],
    ['last_30_days', 'ROLLING', '2026-09-14T15:30:45.250Z', '2026-10-14T15:30:45.250Z', '2026-08-15T15:30:45.250Z', '2026-09-14T15:30:45.250Z'],
    ['this_month', 'CALENDAR', '2026-10-01T00:00:00.000Z', '2026-10-14T15:30:45.250Z', '2026-09-01T00:00:00.000Z', '2026-09-14T15:30:45.250Z'],
    ['previous_month', 'CALENDAR', '2026-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'],
    ['this_year', 'CALENDAR', '2026-01-01T00:00:00.000Z', '2026-10-14T15:30:45.250Z', '2025-01-01T00:00:00.000Z', '2025-10-14T15:30:45.250Z'],
  ] as const)('resolves %s with exact UTC half-open current and previous boundaries', (preset, kind, start, end, previousStart, previousEnd) => {
    expect(resolveExecutivePeriod(preset, now)).toEqual({ preset, kind, start, end, previousStart, previousEnd, timezone: 'UTC' })
  })

  it('clamps this-month comparison when the previous month is shorter', () => {
    expect(resolveExecutivePeriod('this_month', new Date('2026-03-31T15:30:00Z')).previousEnd).toBe('2026-03-01T00:00:00.000Z')
  })

  it('handles leap day, a leap-year elapsed period, month boundaries, and year boundaries', () => {
    const leap = resolveExecutivePeriod('this_year', new Date('2024-02-29T12:00:00Z'))
    expect(leap.previousEnd).toBe('2023-02-28T12:00:00.000Z')
    expect(resolveExecutivePeriod('this_month', new Date('2026-01-01T00:00:00Z')).previousStart).toBe('2025-12-01T00:00:00.000Z')
    expect(resolveExecutivePeriod('this_year', new Date('2026-01-01T00:00:00Z')).previousStart).toBe('2025-01-01T00:00:00.000Z')
    expect(new Date(leap.end).getTime() - new Date(leap.start).getTime()).toBeLessThanOrEqual(366 * 86_400_000)
  })
})

describe('exact comparison foundation', () => {
  it('uses exact decimal strings for normal and negative comparisons', () => {
    expect(compareExactDecimals('15', '10')).toMatchObject({ absoluteChange: '5', percentageChange: '50', percentageAvailable: true })
    expect(compareExactDecimals('-5', '-10')).toMatchObject({ absoluteChange: '5', percentageChange: '50', percentageAvailable: true })
    expect(compareExactDecimals('10.25', '8.10')).toMatchObject({ absoluteChange: '2.15', percentageChange: '26.54321' })
  })

  it('does not fabricate percentages for zero denominators or signed zero crossings', () => {
    expect(compareExactDecimals('4', '0')).toMatchObject({ absoluteChange: '4', percentageChange: null, percentageAvailable: false })
    expect(compareExactDecimals('0', '0')).toMatchObject({ absoluteChange: '0', percentageChange: null, percentageAvailable: false })
    expect(compareExactDecimals('5', '-5')).toMatchObject({ absoluteChange: '10', percentageChange: null, percentageAvailable: false })
    expect(compareExactDecimals('-5', '5')).toMatchObject({ absoluteChange: '-10', percentageChange: null, percentageAvailable: false })
  })

  it('keeps missing, unavailable, and malformed sources unavailable without NaN or Infinity', () => {
    for (const result of [compareExactDecimals(null, '1'), compareExactDecimals('1', null), compareExactDecimals('NaN', '1')]) {
      expect(result.comparisonAvailable).toBe(false)
      expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity/)
    }
  })
})

describe('executive authorization and orchestration foundation', () => {
  it('authorizes Owner and Finance sections while excluding executive access for Operations', () => {
    expect([...authorizedExecutiveSections(owner)]).toContain('operationalStatus')
    expect([...authorizedExecutiveSections(finance)]).toContain('businessPulse')
    expect([...authorizedExecutiveSections(finance)]).toContain('attention')
    expect([...authorizedExecutiveSections(finance)]).not.toContain('operationalStatus')
    expect([...authorizedExecutiveSections(operations)]).toEqual([])
  })

  it('omits unauthorized sensitive sections instead of returning hidden payloads', async () => {
    const response = await getExecutiveDashboardFoundation({ preset: 'today', currency: null }, finance, now)
    expect(response.coverage?.status).toBe('available')
    expect(response.operationalStatus).toBeUndefined()
    expect(response.businessPulse?.status).toBe('not_implemented_yet')
  })

  it('degrades failed readers by section without substituting zero or leaking errors', async () => {
    const readers: ExecutiveSectionReaders = {
      businessPulse: async () => ({ total: '12.50' }),
      growth: async () => { throw new Error('postgres://secret:password@host/internal') },
      acquisition: async () => ({ attributedCustomers: 3 }),
    }
    const response = await orchestrateExecutiveSections({ actor: owner, request: { preset: 'today', currency: null }, referenceTime: now, readers })
    expect(response.businessPulse).toMatchObject({ status: 'available', data: { total: '12.50' } })
    expect(response.growth).toEqual({ status: 'temporarily_unavailable', readAt: now.toISOString(), errorCategory: 'reader_unavailable' })
    expect(response.acquisition).toMatchObject({ status: 'available', data: { attributedCustomers: 3 } })
    expect(JSON.stringify(response)).not.toContain('secret')
    expect(response.growth).not.toHaveProperty('data')
  })

  it('fails the aggregate request when every configured reader fails', async () => {
    await expect(orchestrateExecutiveSections({
      actor: owner,
      request: { preset: 'today', currency: null },
      referenceTime: now,
      readers: { coverage: async () => { throw new Error('offline') } },
    })).rejects.toBeInstanceOf(ExecutiveDashboardUnavailableError)
  })

  it('rejects identifier-bearing or raw sensitive payloads at runtime', async () => {
    expect(isAggregateSafePayload({ total: 1, user_id: 42 })).toBe(false)
    expect(isAggregateSafePayload({ rows: [{ payoutDestination: 'secret' }] })).toBe(false)
    const response = await orchestrateExecutiveSections({
      actor: owner,
      request: { preset: 'today', currency: null },
      referenceTime: now,
      readers: {
        coverage: async () => ({ safe: true }),
        businessPulse: async () => ({ customerId: 123, amount: '5.00' }),
      },
    })
    expect(response.businessPulse).toEqual({ status: 'temporarily_unavailable', readAt: now.toISOString(), errorCategory: 'unsafe_payload' })
    expect(JSON.stringify(response)).not.toContain('123')
  })
})
