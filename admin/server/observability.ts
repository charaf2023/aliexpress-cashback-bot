export interface AdminOperationalLog {
  event: 'notification.detail' | 'notification.audit' | 'notification.retry' | 'notification.acknowledge'
  requestId: string
  notificationId: number
  outcome: 'success' | 'duplicate' | 'not_found' | 'conflict' | 'already_acknowledged' | 'wrong_state' | 'forbidden' | 'unavailable'
  durationMs: number
  actorCapability?: string
}

export function logAdminOperationalEvent(entry: AdminOperationalLog): void {
  console.log(JSON.stringify(entry))
}
