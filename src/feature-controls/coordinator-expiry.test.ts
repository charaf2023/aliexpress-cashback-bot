import { describe, expect, it } from 'vitest'
import { FEATURE_CONTROL_IDS } from './registry'
import { nextFeatureControlAlarmAt } from './expiry'
import type { FeatureControlSnapshot } from './store'

function snapshot(): FeatureControlSnapshot {
  return { loadedAt: 0, controls: Object.fromEntries(FEATURE_CONTROL_IDS.map((featureId, index) => [featureId, {
    featureId, enabled: true, version: index + 1, effectiveAt: '2026-10-10T00:00:00.000Z', disabledUntil: null,
  }])) as FeatureControlSnapshot['controls'] }
}

describe('FeatureControlCoordinator expiry scheduling', () => {
  it('schedules the earliest pending timed disable', () => {
    const value = snapshot()
    value.controls.GOOGLE_SIGN_IN = { ...value.controls.GOOGLE_SIGN_IN, enabled: false, disabledUntil: '2026-10-10T01:00:00.000Z' }
    value.controls.ORDER_CLAIM_SUBMISSION = { ...value.controls.ORDER_CLAIM_SUBMISSION, enabled: false, disabledUntil: '2026-10-10T00:15:00.000Z' }
    expect(nextFeatureControlAlarmAt(value, Date.parse('2026-10-10T00:00:00.000Z')))
      .toBe(Date.parse('2026-10-10T00:15:00.000Z'))
  })

  it('requests immediate retry for an elapsed expiry and ignores indefinite disables', () => {
    const value = snapshot()
    value.controls.GOOGLE_SIGN_IN = { ...value.controls.GOOGLE_SIGN_IN, enabled: false, disabledUntil: '2026-10-09T23:00:00.000Z' }
    value.controls.ORDER_CLAIM_SUBMISSION = { ...value.controls.ORDER_CLAIM_SUBMISSION, enabled: false, disabledUntil: null }
    const now = Date.parse('2026-10-10T00:00:00.000Z')
    expect(nextFeatureControlAlarmAt(value, now)).toBe(now + 1)
  })

  it('deletes the alarm when no timed disable remains', () => {
    expect(nextFeatureControlAlarmAt(snapshot(), 0)).toBeNull()
  })
})
