import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'

export type CustomerAccessAction = 'block' | 'unblock' | 'delete'
export type CustomerAccessInput = { reason: string; confirmation: 'BLOCK' | 'UNBLOCK' | 'DELETE'; acknowledged?: true }

export function parseCustomerAccess(action: CustomerAccessAction, value: unknown): CustomerAccessInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const keys = action === 'unblock' ? ['reason', 'confirmation'] : ['reason', 'confirmation', 'acknowledged']
  if (Object.keys(row).length !== keys.length || Object.keys(row).some(key => !keys.includes(key))) return null
  const reason = typeof row.reason === 'string' ? row.reason.trim() : ''
  const confirmation = action === 'block' ? 'BLOCK' : action === 'unblock' ? 'UNBLOCK' : 'DELETE'
  if (reason.length < 3 || reason.length > 500 || /[\u0000-\u001f\u007f]/.test(reason)
    || row.confirmation !== confirmation || (action !== 'unblock' && row.acknowledged !== true)) return null
  return { reason, confirmation, ...(action === 'unblock' ? {} : { acknowledged: true }) }
}

export async function changeCustomerAccess(
  action: CustomerAccessAction, id: number, input: CustomerAccessInput,
  actor: { subject: string; email: string | null; role: 'owner'; requestId: string },
  env: AdminActionDatabaseEnv,
): Promise<string> {
  const db = createActionDatabase(env)
  const args = [id, input.reason, actor.subject, actor.email, actor.role, actor.requestId, input.confirmation] as const
  const result = action === 'block'
    ? await db.execute<{ result: string }>(sql`select admin_actions_api.block_customer_account(${args[0]},${args[1]},${args[2]},${args[3]},${args[4]},${args[5]},${args[6]},${input.acknowledged === true}) as result`)
    : action === 'unblock'
      ? await db.execute<{ result: string }>(sql`select admin_actions_api.unblock_customer_account(${args[0]},${args[1]},${args[2]},${args[3]},${args[4]},${args[5]},${args[6]}) as result`)
      : await db.execute<{ result: string }>(sql`select admin_actions_api.delete_customer_account_releasing_identity(${args[0]},${args[1]},${args[2]},${args[3]},${args[4]},${args[5]},${args[6]},${input.acknowledged === true}) as result`)
  const value = result.rows[0]?.result
  if (!value || !['active', 'blocked', 'deleted', 'not_found', 'already_active', 'already_blocked',
    'already_deleted', 'pending_withdrawal', 'unsettled_cashback', 'unsettled_claim',
    'unresolved_reconciliation'].includes(value)) throw new Error('Customer access action returned an unknown result.')
  return value
}
