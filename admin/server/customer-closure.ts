import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export type CustomerClosureInput = { reason: string; confirmation: 'DELETE'; acknowledged: true }

export function parseCustomerClosure(value: unknown): CustomerClosureInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (Object.keys(row).length !== 3 || Object.keys(row).some(key => !['reason', 'confirmation', 'acknowledged'].includes(key))) return null
  const reason = typeof row.reason === 'string' ? row.reason.trim() : ''
  return reason.length >= 3 && reason.length <= 500 && !/[\u0000-\u001f\u007f]/.test(reason)
    && row.confirmation === 'DELETE' && row.acknowledged === true
    ? { reason, confirmation: 'DELETE', acknowledged: true } : null
}

export type CustomerClosureResult = 'closed' | 'already_closed' | 'not_found' | 'pending_withdrawal'
  | 'unsettled_cashback' | 'unsettled_claim' | 'unresolved_reconciliation'

export async function closeCustomerAccount(
  id: number, input: CustomerClosureInput,
  actor: { subject: string; email: string | null; role: 'owner'; requestId: string },
  env: AdminActionDatabaseEnv,
): Promise<CustomerClosureResult> {
  const result = await createActionDatabase(env).execute<{ result: CustomerClosureResult }>(sql`
    select admin_actions_api.close_customer_account(${id},${input.reason},${actor.subject},
      ${actor.email},${actor.role},${actor.requestId},${input.confirmation},${input.acknowledged}) as result
  `)
  const value = result.rows[0]?.result
  if (!value || !['closed','already_closed','not_found','pending_withdrawal','unsettled_cashback',
    'unsettled_claim','unresolved_reconciliation'].includes(value)) throw new Error('Customer closure returned an unknown result.')
  return value
}
