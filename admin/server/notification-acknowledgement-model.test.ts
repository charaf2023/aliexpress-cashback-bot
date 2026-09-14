import { describe, expect, it } from 'vitest'
import {
  deriveNotificationAcknowledgementEligibility,
  deriveNotificationRetryEligibility,
  type NotificationRetryFacts,
} from './notification-read-model'

function facts(overrides: Partial<NotificationRetryFacts> = {}): NotificationRetryFacts {
  return {
    status: 'failed',
    deliveryAttempts: 9,
    manualRetryUsed: true,
    acknowledged: false,
    locked: false,
    activelyLocked: false,
    staleLock: false,
    ...overrides,
  }
}

describe('notification acknowledgement eligibility', () => {
  it('allows only terminal failure after the manual retry has failed', () => {
    expect(deriveNotificationAcknowledgementEligibility(facts())).toEqual({ eligible: true, reason: 'eligible' })
    expect(deriveNotificationAcknowledgementEligibility(facts({ deliveryAttempts: 8, manualRetryUsed: false }))).toEqual({ eligible: false, reason: 'retry_path_not_exhausted' })
    expect(deriveNotificationAcknowledgementEligibility(facts({ deliveryAttempts: 9, manualRetryUsed: false }))).toEqual({ eligible: false, reason: 'retry_path_not_exhausted' })
  })

  it('denies pending, sending, sent, locked, unknown, and acknowledged notifications', () => {
    expect(deriveNotificationAcknowledgementEligibility(facts({ status: 'pending' })).reason).toBe('pending')
    expect(deriveNotificationAcknowledgementEligibility(facts({ status: 'sending' })).reason).toBe('sending')
    expect(deriveNotificationAcknowledgementEligibility(facts({ status: 'sent' })).reason).toBe('sent')
    expect(deriveNotificationAcknowledgementEligibility(facts({ status: 'failed', locked: true, activelyLocked: true })).reason).toBe('locked')
    expect(deriveNotificationAcknowledgementEligibility(facts({ status: 'unexpected' })).reason).toBe('unknown_state')
    expect(deriveNotificationAcknowledgementEligibility(facts({ acknowledged: true })).reason).toBe('already_acknowledged')
  })

  it('prevents acknowledged notifications from re-entering the manual retry path', () => {
    expect(deriveNotificationRetryEligibility(facts({ deliveryAttempts: 8, manualRetryUsed: false, acknowledged: true }))).toEqual({ eligible: false, reason: 'acknowledged' })
  })
})
