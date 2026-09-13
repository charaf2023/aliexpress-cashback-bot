export interface AdminOperationalLog {
  event: 'notification.detail' | 'notification.audit' | 'notification.retry'
  requestId: string
  notificationId: number
  outcome: 'success' | 'not_found' | 'conflict' | 'forbidden' | 'unavailable'
  durationMs: number
  actorCapability?: string
}

export function logAdminOperationalEvent(entry: AdminOperationalLog): void {
  console.log(JSON.stringify(entry))
}
