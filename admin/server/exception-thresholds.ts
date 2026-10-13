import {
  NOTIFICATION_AUTOMATIC_RETRY_CEILING,
  NOTIFICATION_STALE_LOCK_MINUTES,
} from './notification-read-model'

const HOUR = 60 * 60
const DAY = 24 * HOUR

export const EXCEPTION_THRESHOLDS = Object.freeze({
  claimUrgentAfterDeadlineSeconds: 2 * HOUR,
  providerObservationAttentionSeconds: 24 * HOUR,
  providerObservationUrgentSeconds: 72 * HOUR,
  providerNeedsReviewOccurrences: 3,
  providerNeedsReviewWindowSeconds: 7 * DAY,
  settledWaitingFundingAttentionSeconds: 7 * DAY,
  settledWaitingFundingUrgentSeconds: 30 * DAY,
  fundingDraftAttentionSeconds: 7 * DAY,
  fundingDraftUrgentSeconds: 30 * DAY,
  withdrawalRequestedAttentionSeconds: 24 * HOUR,
  withdrawalRequestedUrgentSeconds: 72 * HOUR,
  withdrawalProcessingAttentionSeconds: 24 * HOUR,
  withdrawalProcessingUrgentSeconds: 168 * HOUR,
  payoutParentFinalizationGraceSeconds: HOUR,
  supportWaitingAttentionSeconds: 4 * HOUR,
  supportWaitingUrgentSeconds: 24 * HOUR,
  deliveryPendingAttentionSeconds: HOUR,
  deliveryStaleLockSeconds: NOTIFICATION_STALE_LOCK_MINUTES * 60,
  notificationRetryCeiling: NOTIFICATION_AUTOMATIC_RETRY_CEILING,
  repeatedJobFailureCount: 3,
  scheduledJobEvidenceWindowSeconds: Object.freeze({
    payment_discovery: 15 * 60,
    lifecycle: 2 * HOUR,
    invalid: 26 * HOUR,
  }),
})

export type ScheduledExceptionJobType = keyof typeof EXCEPTION_THRESHOLDS.scheduledJobEvidenceWindowSeconds

export function financialReconciliationStaleSeconds(value: string | undefined): number {
  const hours = value ?? '72'
  return /^\d+$/.test(hours) && Number(hours) >= 1 && Number(hours) <= 24 * 365
    ? Number(hours) * HOUR
    : 72 * HOUR
}
