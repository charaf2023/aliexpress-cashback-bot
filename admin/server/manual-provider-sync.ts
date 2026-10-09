import { validateIdempotencyKey, validateReason } from './action-security'

export interface ManualProviderSyncBody {
  idempotencyKey: string
  reason: string
  confirmSync: true
}

export function parseManualProviderSyncBody(body: unknown): ManualProviderSyncBody | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  if (Object.keys(value).some((key) => !['idempotencyKey', 'reason', 'confirmSync'].includes(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || value.confirmSync !== true) return null
  return { idempotencyKey, reason, confirmSync: true }
}
