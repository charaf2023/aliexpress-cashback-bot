import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURE_CONTROL_IDS, FEATURE_CONTROL_REGISTRY, type FeatureControlId } from './registry'
import { checkFeatureControl, refreshFeatureControlSnapshot, resetFeatureControlCacheForTest } from './service'
import type { FeatureControlSnapshot } from './store'

function snapshot(overrides: Partial<Record<FeatureControlId, boolean>> = {}): FeatureControlSnapshot {
  return {
    loadedAt: Date.now(),
    controls: Object.fromEntries(FEATURE_CONTROL_IDS.map((featureId, index) => [featureId, {
      featureId,
      enabled: overrides[featureId] ?? true,
      version: index + 1,
      effectiveAt: '2026-10-09T00:00:00.000Z',
      disabledUntil: null,
    }])) as FeatureControlSnapshot['controls'],
  }
}

function environment(
  getSnapshot = vi.fn(async () => ({ snapshot: snapshot(), source: 'authoritative' as const })),
  refresh = vi.fn(async () => snapshot()),
) {
  return {
    env: { FEATURE_CONTROL_COORDINATOR: { getByName: vi.fn(() => ({ getSnapshot, refresh })) } } as never,
    getSnapshot,
    refresh,
  }
}

describe('feature-control central API', () => {
  beforeEach(() => resetFeatureControlCacheForTest())

  it('loads an enabled typed snapshot once per isolate TTL', async () => {
    const fixture = environment()
    for (const featureId of FEATURE_CONTROL_IDS) {
      expect((await checkFeatureControl(featureId, fixture.env)).enabled).toBe(true)
    }
    expect(fixture.getSnapshot).toHaveBeenCalledOnce()
  })

  it('lets the customer-mutations master override every subordinate customer mutation', async () => {
    const fixture = environment(vi.fn(async () => ({ snapshot: snapshot({ CUSTOMER_MUTATIONS: false }), source: 'authoritative' as const })))
    for (const featureId of FEATURE_CONTROL_IDS) {
      const decision = await checkFeatureControl(featureId, fixture.env)
      const overridden = FEATURE_CONTROL_REGISTRY[featureId].overriddenByCustomerMutations
      expect(decision.enabled).toBe(featureId === 'CUSTOMER_MUTATIONS' || overridden ? false : true)
      expect(decision.masterOverride).toBe(overridden)
    }
  })

  it('treats an elapsed timed disable as enabled even before the alarm appends a new version', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T00:00:00.000Z'))
    const expired = snapshot()
    expired.controls.ORDER_CLAIM_SUBMISSION = {
      ...expired.controls.ORDER_CLAIM_SUBMISSION,
      enabled: false,
      disabledUntil: '2026-10-09T00:00:00.000Z',
    }
    const fixture = environment(vi.fn(async () => ({ snapshot: expired, source: 'authoritative' as const })))
    const decision = await checkFeatureControl('ORDER_CLAIM_SUBMISSION', fixture.env, 'order_claim')
    expect(decision.enabled).toBe(true)
    expect(decision.effectiveSource).toBe('authoritative')
    vi.useRealTimers()
  })

  it('preserves every approved fail-open and fail-closed policy without a snapshot', async () => {
    const env = {} as never
    for (const featureId of FEATURE_CONTROL_IDS) {
      const decision = await checkFeatureControl(featureId, env)
      expect(decision.enabled).toBe(FEATURE_CONTROL_REGISTRY[featureId].failPolicy === 'open')
      expect(decision.effectiveSource).toBe('fail_policy')
    }
  })

  it('retains an isolate last-known-good snapshot through a later coordinator failure', async () => {
    vi.useFakeTimers()
    const getSnapshot = vi.fn().mockResolvedValueOnce({ snapshot: snapshot({ SHOP_LINK_GENERATION: false }), source: 'authoritative' })
      .mockRejectedValueOnce(new Error('database unavailable'))
    const fixture = environment(getSnapshot)
    expect((await checkFeatureControl('SHOP_LINK_GENERATION', fixture.env)).enabled).toBe(false)
    vi.advanceTimersByTime(3_000)
    const second = await checkFeatureControl('SHOP_LINK_GENERATION', fixture.env)
    expect(second.enabled).toBe(false)
    expect(second.effectiveSource).toBe('last_known_good')
    vi.useRealTimers()
  })

  it('forces the named coordinator to refresh after an Admin write', async () => {
    const refreshed = snapshot({ SUPPORT_REPLIES: false })
    const fixture = environment(undefined, vi.fn(async () => refreshed))
    expect(await refreshFeatureControlSnapshot(fixture.env)).toEqual(refreshed)
    expect(fixture.refresh).toHaveBeenCalledOnce()
    expect((await checkFeatureControl('SUPPORT_REPLIES', fixture.env)).enabled).toBe(false)
  })
})
