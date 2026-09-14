import { describe, expect, it } from 'vitest'
import {
  deriveNotificationRetryEligibility,
  safeNotificationFailureCategory,
} from './notification-read-model'

function eligibility(status: string, deliveryAttempts: number, manualRetryUsed = false) {
  return deriveNotificationRetryEligibility({
    status,
    deliveryAttempts,
    manualRetryUsed,
    acknowledged: false,
    locked: false,
    activelyLocked: status === 'sending',
    staleLock: false,
  })
}

describe('notification retry read model', () => {
  it('presents only failed notifications at the automatic ceiling as eligible', () => {
    expect(eligibility('failed', 8)).toEqual({ eligible: true, reason: 'eligible' })
    expect(eligibility('failed', 7)).toEqual({ eligible: false, reason: 'automatic_retries_not_exhausted' })
    expect(eligibility('failed', 8, true)).toEqual({ eligible: false, reason: 'manual_retry_used' })
    expect(eligibility('failed', 9)).toEqual({ eligible: false, reason: 'retry_limit_exceeded' })
  })

  it('fails safely for active, terminal, and unknown states', () => {
    expect(eligibility('pending', 3).reason).toBe('pending')
    expect(eligibility('sending', 4).reason).toBe('sending')
    expect(eligibility('sent', 1).reason).toBe('sent')
    expect(eligibility('unexpected', 8).reason).toBe('unknown_state')
  })

  it('does not expose raw failure values', () => {
    expect(safeNotificationFailureCategory('delivery_failed')).toBe('Delivery failed')
    expect(safeNotificationFailureCategory('provider secret detail')).toBe('Unknown')
    expect(safeNotificationFailureCategory(null)).toBeNull()
  })
})
