import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export type OrderResyncOutcome =
  | 'UPDATED'
  | 'NO_CHANGE'
  | 'NOT_FOUND'
  | 'NEEDS_FINANCIAL_RECONCILIATION'
  | 'IDENTITY_CONFLICT'
  | 'STALE_PROVIDER_RESPONSE'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'MALFORMED_PROVIDER_RESPONSE'
  | 'COOLDOWN'

export interface PreparedOrderResync {
  resultCode: 'ready' | 'duplicate' | 'in_progress' | 'not_found' | 'cooldown'
  attemptId: number
  storedOutcome: OrderResyncOutcome | null
  cooldownUntil: string | null
}

export interface CompletedOrderResync {
  resultCode: OrderResyncOutcome
  replayed: boolean
  claimBefore: string | null
  claimAfter: string | null
  changedOrderCount: number
  itemsCreated: number
  itemsSettled: number
  itemsCancelled: number
  itemsReversed: number
  settlementIssues: number
  warnings: string[]
  changedFields: string[]
}

function integer(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(String(value))
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Order resync returned an invalid integer.')
  return parsed
}

function timestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const parsed = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(parsed.getTime())) throw new Error('Order resync returned an invalid timestamp.')
  return parsed.toISOString()
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('Order resync returned an invalid string array.')
  }
  return value
}

export async function prepareOrderResync(input: {
  orderId: string
  actorSubject: string
  actorEmail: string | null
  requestId: string
  idempotencyKey: string
  reason: string
  confirmResync: true
}, env: AdminActionDatabaseEnv): Promise<PreparedOrderResync> {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.prepare_order_resync(
      ${input.orderId}::text, ${input.actorSubject}::text, ${input.actorEmail}::text,
      'finance'::text, ${input.requestId}::text, ${input.idempotencyKey}::text,
      ${input.reason}::text, ${input.confirmResync}::boolean
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Order resync preparation returned no result.')
  return {
    resultCode: String(row.result_code) as PreparedOrderResync['resultCode'],
    attemptId: integer(row.attempt_id),
    storedOutcome: row.stored_outcome === null ? null : String(row.stored_outcome) as OrderResyncOutcome,
    cooldownUntil: timestamp(row.cooldown_until),
  }
}

export async function completeOrderResyncFailure(input: {
  attemptId: number
  actorSubject: string
  requestId: string
  resultCode: Extract<OrderResyncOutcome, 'NOT_FOUND' | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED' | 'MALFORMED_PROVIDER_RESPONSE' | 'IDENTITY_CONFLICT'>
  responseHash?: string | null
}, env: AdminActionDatabaseEnv): Promise<{ resultCode: OrderResyncOutcome; replayed: boolean }> {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.complete_order_resync_failure(
      ${input.attemptId}::bigint, ${input.actorSubject}::text, ${input.requestId}::text,
      ${input.resultCode}::text, ${input.responseHash ?? null}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Order resync failure completion returned no result.')
  return { resultCode: String(row.result_code) as OrderResyncOutcome, replayed: row.replayed === true }
}

export async function completeOrderResync(input: {
  attemptId: number
  actorSubject: string
  requestId: string
  observedAt: Date
  expectedTrackingId: string
  expectedShipToCountry: string
  customerShareBps: number
  responseHash: string
  orders: readonly Record<string, unknown>[]
}, env: AdminActionDatabaseEnv): Promise<CompletedOrderResync> {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.complete_order_resync(
      ${input.attemptId}::bigint, ${input.actorSubject}::text, ${input.requestId}::text,
      ${input.observedAt}::timestamptz, ${input.expectedTrackingId}::text,
      ${input.expectedShipToCountry}::text, ${input.customerShareBps}::integer,
      ${input.responseHash}::text, ${JSON.stringify(input.orders)}::jsonb
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Order resync completion returned no result.')
  return {
    resultCode: String(row.result_code) as OrderResyncOutcome,
    replayed: row.replayed === true,
    claimBefore: row.claim_before == null ? null : String(row.claim_before),
    claimAfter: row.claim_after == null ? null : String(row.claim_after),
    changedOrderCount: integer(row.changed_order_count),
    itemsCreated: integer(row.items_created),
    itemsSettled: integer(row.items_settled),
    itemsCancelled: integer(row.items_cancelled),
    itemsReversed: integer(row.items_reversed),
    settlementIssues: integer(row.settlement_issues),
    warnings: stringArray(row.warnings),
    changedFields: stringArray(row.changed_fields),
  }
}
