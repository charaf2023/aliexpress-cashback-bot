import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export type OrderDeleteInput = { reason: string; confirmation: 'DELETE'; acknowledged: true }

export function parseOrderDelete(value: unknown): OrderDeleteInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (Object.keys(row).length !== 3 || Object.keys(row).some(key => !['reason', 'confirmation', 'acknowledged'].includes(key))) return null
  const reason = typeof row.reason === 'string' ? row.reason.trim() : ''
  return reason.length >= 3 && reason.length <= 500 && !/[\u0000-\u001f\u007f]/.test(reason)
    && row.confirmation === 'DELETE' && row.acknowledged === true
    ? { reason, confirmation: 'DELETE', acknowledged: true } : null
}

export type OrderDeleteResult = 'deleted' | 'not_found' | 'processed_order' | 'history_present'

export async function deleteUnprocessedOrder(
  orderId: string, input: OrderDeleteInput,
  actor: { subject: string; email: string | null; role: 'owner'; requestId: string },
  env: AdminActionDatabaseEnv,
): Promise<OrderDeleteResult> {
  const result = await createActionDatabase(env).execute<{ result: OrderDeleteResult }>(sql`
    select admin_actions_api.delete_unprocessed_order(${orderId},${input.reason},${actor.subject},
      ${actor.email},${actor.role},${actor.requestId},${input.confirmation},${input.acknowledged}) as result
  `)
  const value = result.rows[0]?.result
  if (!value || !['deleted', 'not_found', 'processed_order', 'history_present'].includes(value)) {
    throw new Error('Order deletion returned an unknown result.')
  }
  return value
}
