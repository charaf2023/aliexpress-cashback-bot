export const NOTIFICATION_AUTOMATIC_RETRY_CEILING = 8
export const NOTIFICATION_STALE_LOCK_MINUTES = 10

export interface NotificationRetryFacts {
  status: string
  deliveryAttempts: number
  manualRetryUsed: boolean
  acknowledged: boolean
  locked: boolean
  activelyLocked: boolean
  staleLock: boolean
}

export interface NotificationRetryEligibility {
  eligible: boolean
  reason:
    | 'eligible'
    | 'pending'
    | 'sending'
    | 'sent'
    | 'automatic_retries_not_exhausted'
    | 'manual_retry_used'
    | 'acknowledged'
    | 'retry_limit_exceeded'
    | 'unknown_state'
}

export function deriveNotificationRetryEligibility(facts: NotificationRetryFacts): NotificationRetryEligibility {
  if (facts.status === 'pending') return { eligible: false, reason: 'pending' }
  if (facts.status === 'sending') return { eligible: false, reason: 'sending' }
  if (facts.status === 'sent') return { eligible: false, reason: 'sent' }
  if (facts.status !== 'failed') return { eligible: false, reason: 'unknown_state' }
  if (facts.acknowledged) return { eligible: false, reason: 'acknowledged' }
  if (facts.deliveryAttempts < NOTIFICATION_AUTOMATIC_RETRY_CEILING) {
    return { eligible: false, reason: 'automatic_retries_not_exhausted' }
  }
  if (facts.manualRetryUsed) return { eligible: false, reason: 'manual_retry_used' }
  if (facts.deliveryAttempts > NOTIFICATION_AUTOMATIC_RETRY_CEILING) {
    return { eligible: false, reason: 'retry_limit_exceeded' }
  }
  return { eligible: true, reason: 'eligible' }
}

export function safeNotificationFailureCategory(lastError: unknown): string | null {
  if (lastError === null || lastError === undefined || lastError === '') return null
  if (lastError === 'delivery_failed') return 'Delivery failed'
  if (lastError === 'delivery_retryable') return 'Retryable Telegram failure'
  if (lastError === 'delivery_terminal') return 'Terminal Telegram failure'
  if (lastError === 'delivery_ambiguous') return 'Ambiguous delivery — manual review required'
  return 'Unknown'
}

export interface NotificationAcknowledgementEligibility {
  eligible: boolean
  reason:
    | 'eligible'
    | 'already_acknowledged'
    | 'pending'
    | 'sending'
    | 'sent'
    | 'locked'
    | 'retry_path_not_exhausted'
    | 'unknown_state'
}

export function deriveNotificationAcknowledgementEligibility(
  facts: NotificationRetryFacts,
): NotificationAcknowledgementEligibility {
  if (facts.acknowledged) return { eligible: false, reason: 'already_acknowledged' }
  if (facts.status === 'pending') return { eligible: false, reason: 'pending' }
  if (facts.status === 'sending') return { eligible: false, reason: 'sending' }
  if (facts.status === 'sent') return { eligible: false, reason: 'sent' }
  if (facts.status !== 'failed') return { eligible: false, reason: 'unknown_state' }
  if (facts.locked || facts.activelyLocked || facts.staleLock) return { eligible: false, reason: 'locked' }
  if (facts.deliveryAttempts <= NOTIFICATION_AUTOMATIC_RETRY_CEILING || !facts.manualRetryUsed) {
    return { eligible: false, reason: 'retry_path_not_exhausted' }
  }
  return { eligible: true, reason: 'eligible' }
}
