export interface AdminOperationalLog {
  event: 'notification.detail' | 'notification.audit' | 'notification.retry' | 'notification.acknowledge' | 'withdrawal.start_processing' | 'withdrawal.reject'
  requestId: string
  notificationId?: number
  withdrawalId?: number
  outcome: 'success' | 'duplicate' | 'not_found' | 'conflict' | 'already_acknowledged' | 'wrong_state' | 'forbidden' | 'unavailable'
  durationMs: number
  actorCapability?: string
}

export function logAdminOperationalEvent(entry: AdminOperationalLog): void {
  console.log(JSON.stringify(entry))
}
