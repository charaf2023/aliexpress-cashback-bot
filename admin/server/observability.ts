export interface AdminOperationalLog {
  event: 'notification.detail' | 'notification.audit' | 'notification.retry' | 'notification.acknowledge' | 'withdrawal.start_processing' | 'withdrawal.reject' | 'withdrawal.allocation.destination_reveal' | 'withdrawal.allocation.mark_paid_usdt' | 'withdrawal.allocation.mark_paid_mobile' | 'withdrawal.allocation.mark_paid_manual' | 'withdrawal.allocation.mark_failed' | 'withdrawal.allocation.retry_failed' | 'withdrawal.allocation.replacement_requested' | 'withdrawal.finalize_paid' | 'order.resync' | 'provider.sync' | 'financial_reconciliation.review' | 'funding.create' | 'funding.confirm' | 'funding.cancel'
  requestId: string
  notificationId?: number
  withdrawalId?: number
  allocationId?: number
  orderId?: string
  conflictId?: number
  batchId?: number
  outcome: 'started' | 'completed' | 'failed' | 'success' | 'duplicate' | 'created' | 'confirmed' | 'cancelled' | 'not_found' | 'conflict' | 'already_acknowledged' | 'wrong_state' | 'forbidden' | 'unavailable' | 'disabled' | 'replacement_requested' | 'no_change' | 'needs_review' | 'stale' | 'rate_limited' | 'malformed' | 'cooldown'
  durationMs: number
  actorCapability?: string
  actorSubject?: string
  reason?: string
  counts?: Record<string, number>
}

export function logAdminOperationalEvent(entry: AdminOperationalLog): void {
  // Durable Admin audit retains actor/reason/target references. Worker Logs are
  // deliberately low-cardinality and never receive those identifiers.
  console.log(JSON.stringify({
    event:entry.event,
    component:'admin_worker',
    operation:entry.event,
    outcome:entry.outcome,
    duration_ms:entry.durationMs,
    ...(entry.actorCapability?{actor_capability:entry.actorCapability}:{}),
    ...(entry.counts?{counts:entry.counts}:{}),
  }))
}
