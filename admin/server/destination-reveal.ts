import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateReason } from './action-security'

export interface DestinationRevealInput {
  withdrawalId: number
  allocationId: number
  actorSubject: string
  actorEmail: string | null
  actorRole: string
  requestId: string
  reason: string
}

export type RevealedDestination =
  | { type: 'usdt_wallet'; walletAddress: string; walletNetwork: string }
  | { type: 'mobile_topup'; phoneNumber: string; mobileOperator: string }
  | { type: 'account_identifier'; accountIdentifier: string }
  | { type: 'manual_payout'; fields: Array<{ key: string; label: string; value: string }> }

export interface DestinationRevealResult {
  resultCode: 'revealed' | 'not_found' | 'conflict'
  methodCode: string | null
  destination: RevealedDestination | null
}

interface RevealRow extends Record<string, unknown> {
  result_code: unknown
  method_code: unknown
  destination_type: unknown
  destination_data: unknown
}

export function parseDestinationRevealBody(body: unknown): { reason: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  if (Object.keys(record).some((key) => key !== 'reason')) return null
  const reason = validateReason(record.reason)
  return reason && reason.length >= 3 && !/[\u0000-\u001f\u007f]/.test(reason)
    ? { reason }
    : null
}

function destinationFromRow(type: unknown, value: unknown): RevealedDestination | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (type === 'usdt_wallet'
    && typeof record.walletAddress === 'string'
    && typeof record.walletNetwork === 'string') {
    return { type, walletAddress: record.walletAddress, walletNetwork: record.walletNetwork }
  }
  if (type === 'mobile_topup'
    && typeof record.phoneNumber === 'string'
    && typeof record.mobileOperator === 'string') {
    return { type, phoneNumber: record.phoneNumber, mobileOperator: record.mobileOperator }
  }
  if (type === 'account_identifier' && typeof record.accountIdentifier === 'string') {
    return { type, accountIdentifier: record.accountIdentifier }
  }
  if (type === 'manual_payout' && Array.isArray(record.fields)
    && record.fields.length >= 1 && record.fields.length <= 8
    && record.fields.every(field => field && typeof field === 'object'
      && typeof field.key === 'string' && typeof field.label === 'string'
      && typeof field.value === 'string')) {
    return { type, fields: record.fields as Array<{ key: string; label: string; value: string }> }
  }
  return null
}

export async function revealWithdrawalAllocationDestination(
  input: DestinationRevealInput,
  env: AdminActionDatabaseEnv,
): Promise<DestinationRevealResult> {
  const db = createActionDatabase(env)
  const result = await db.execute<RevealRow>(sql`
    select * from admin_actions_api.reveal_withdrawal_allocation_destination_v2(
      ${input.withdrawalId}::integer,
      ${input.allocationId}::integer,
      ${input.actorSubject}::text,
      ${input.actorEmail}::text,
      ${input.actorRole}::text,
      ${input.requestId}::text,
      ${input.reason}::text
    )
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Destination reveal returned no result.')
  const resultCode = String(row.result_code)
  if (!['revealed', 'not_found', 'conflict'].includes(resultCode)) {
    throw new Error('Destination reveal returned an unsupported result.')
  }
  const destination = resultCode === 'revealed'
    ? destinationFromRow(row.destination_type, row.destination_data)
    : null
  if (resultCode === 'revealed' && !destination) {
    throw new Error('Destination reveal returned an invalid destination.')
  }
  return {
    resultCode: resultCode as DestinationRevealResult['resultCode'],
    methodCode: row.method_code === null ? null : String(row.method_code),
    destination,
  }
}
