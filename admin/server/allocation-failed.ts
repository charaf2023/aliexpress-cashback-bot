import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'
import {
  isConfirmedUnpaidFailureCategory,
  type ConfirmedUnpaidFailureCategory,
} from '../shared/allocation-failure'

export interface MarkAllocationFailedInput {
  withdrawalId: number
  allocationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: 'finance'
  requestId: string
  idempotencyKey: string
  reason: string
  failureCategory: ConfirmedUnpaidFailureCategory
  confirmNoValueDelivered: true
}

export interface MarkAllocationFailedResult {
  resultCode: 'failed_recorded' | 'duplicate' | 'not_found' | 'conflict'
  resultingState: string | null
  failedAt: string | null
  failureCategory: string | null
}

interface MarkFailedRow extends Record<string, unknown> {
  result_code: unknown
  resulting_state: unknown
  failed_at: unknown
  failure_category: unknown
}

export function parseMarkAllocationFailedBody(body: unknown): {
  idempotencyKey: string
  reason: string
  failureCategory: ConfirmedUnpaidFailureCategory
  confirmNoValueDelivered: true
} | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const value = body as Record<string, unknown>
  const allowed = new Set([
    'idempotencyKey', 'reason', 'failureCategory', 'confirmNoValueDelivered',
  ])
  if (Object.keys(value).some((key) => !allowed.has(key))) return null
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  const reason = validateReason(value.reason)
  const failureCategory = typeof value.failureCategory === 'string'
    ? value.failureCategory
    : ''
  if (!idempotencyKey || !reason || reason.length < 3
    || /[\u0000-\u001f\u007f]/.test(reason)
    || !isConfirmedUnpaidFailureCategory(failureCategory)
    || value.confirmNoValueDelivered !== true) return null
  return {
    idempotencyKey,
    reason,
    failureCategory,
    confirmNoValueDelivered: true,
  }
}

function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

export async function markAllocationFailed(
  input: MarkAllocationFailedInput,
  env: AdminActionDatabaseEnv,
): Promise<MarkAllocationFailedResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<MarkFailedRow>(sql`
    select * from admin_actions_api.mark_allocation_failed(
      ${input.withdrawalId}::integer,
      ${input.allocationId}::integer,
      ${input.actorSubject}::text,
      ${input.actorEmail}::text,
      ${input.actorRole}::text,
      ${input.requestId}::text,
      ${input.idempotencyKey}::text,
      ${input.reason}::text,
      ${input.failureCategory}::text,
      ${input.confirmNoValueDelivered}::boolean
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Allocation failure recording returned no result.')
  const resultCode = String(row.result_code)
  if (!['failed_recorded', 'duplicate', 'not_found', 'conflict'].includes(resultCode)) {
    throw new Error('Allocation failure recording returned an unsupported result.')
  }
  return {
    resultCode: resultCode as MarkAllocationFailedResult['resultCode'],
    resultingState: optionalText(row.resulting_state),
    failedAt: row.failed_at instanceof Date ? row.failed_at.toISOString() : optionalText(row.failed_at),
    failureCategory: optionalText(row.failure_category),
  }
}
