import { neon } from '@neondatabase/serverless'
import type { DatabaseEnv } from '../db/client'
import { parseMethodPresentation, type MethodPresentation } from './method-presentation'

export interface ReplacementBotEnv extends DatabaseEnv {
  BOT_REPLACEMENT_DATABASE_URL?: string
}

export interface ReplacementRequestState {
  requestId: number
  amountUsd: string
  status: 'pending_customer' | 'completed' | 'cancelled' | 'expired'
  expiresAt: string
}

export interface CustomerReplacementRequest {
  reference: string
  amountUsd: string
  status: 'pending_customer'
  expiresAt: string
}

export interface ReplacementMethod {
  id: number
  code: string
  displayName: string
  destinationType: 'usdt_wallet' | 'mobile_topup'
  payoutCurrency: string
  presentation: MethodPresentation
}

export interface ReplacementDraft {
  requestId: number
  paymentMethodId: number
  destinationData: Record<string, string>
  expiresAt: string
}

function requireReplacementUrl(value: string | undefined): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('BOT_REPLACEMENT_DATABASE_URL is missing.')
  }
  return value.trim()
}

function client(env: ReplacementBotEnv) {
  return neon(requireReplacementUrl(env.BOT_REPLACEMENT_DATABASE_URL))
}

function asDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string' && value.length > 0) return value
  throw new Error('Invalid replacement expiry.')
}

export async function getReplacementRequestForCustomer(
  requestId: number,
  telegramReference: string,
  env: ReplacementBotEnv,
): Promise<ReplacementRequestState | null> {
  const rows = await client(env)`select * from bot_actions_api.get_replacement_request_for_customer(${requestId}::integer, ${telegramReference}::text)`
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  const status = String(row.status)
  if (!['pending_customer', 'completed', 'cancelled', 'expired'].includes(status)) throw new Error('Invalid replacement status.')
  return { requestId: Number(row.request_id), amountUsd: String(row.amount_usd), status: status as ReplacementRequestState['status'], expiresAt: asDate(row.expires_at) }
}

export async function listEnabledReplacementMethods(env: ReplacementBotEnv): Promise<ReplacementMethod[]> {
  const rows = await client(env)`select * from bot_actions_api.list_enabled_replacement_method_forms()`
  return rows.flatMap((row) => {
    const destinationType = String(row.destination_type) as ReplacementMethod['destinationType']
    const presentation = parseMethodPresentation(row.customer_presentation, destinationType)
    if (!presentation) return []
    return [{
    id: Number(row.payment_method_id),
    code: String(row.code),
    displayName: String(row.display_name),
    destinationType,
    payoutCurrency: String(row.payout_currency),
    presentation,
    }]
  })
}

export async function listReplacementRequestsForUser(
  userId: number,
  env: ReplacementBotEnv,
): Promise<CustomerReplacementRequest[]> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid_customer')
  const rows = await client(env)`select * from bot_actions_api.list_replacement_requests_for_customer_id(${userId}::integer)`
  return rows.map((row) => {
    const status = String(row.status)
    const reference = String(row.web_reference)
    if (status !== 'pending_customer' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference)) {
      throw new Error('Invalid customer replacement request.')
    }
    return { reference, amountUsd: String(row.amount_usd), status, expiresAt: asDate(row.expires_at) }
  })
}

export async function saveReplacementDraft(
  requestId: number,
  telegramReference: string,
  paymentMethodId: number,
  destinationData: Record<string, string>,
  env: ReplacementBotEnv,
): Promise<'saved' | 'conflict' | 'forbidden' | 'not_found'> {
  const rows = await client(env)`select * from bot_actions_api.save_replacement_draft(${requestId}::integer, ${telegramReference}::text, ${paymentMethodId}::integer, ${JSON.stringify(destinationData)}::jsonb)`
  return String((rows[0] as Record<string, unknown> | undefined)?.result_code ?? 'conflict') as 'saved' | 'conflict' | 'forbidden' | 'not_found'
}

export async function getReplacementDraft(
  requestId: number,
  telegramReference: string,
  env: ReplacementBotEnv,
): Promise<ReplacementDraft | null> {
  const rows = await client(env)`select * from bot_actions_api.get_replacement_draft(${requestId}::integer, ${telegramReference}::text)`
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  const raw = row.destination_data
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid replacement draft.')
  return { requestId: Number(row.request_id), paymentMethodId: Number(row.payment_method_id), destinationData: raw as Record<string, string>, expiresAt: asDate(row.expires_at) }
}

export async function getActiveReplacementDraft(
  telegramReference: string,
  env: ReplacementBotEnv,
): Promise<ReplacementDraft | null> {
  const rows = await client(env)`select * from bot_actions_api.get_active_replacement_draft_for_customer(${telegramReference}::text)`
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  const raw = row.destination_data
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid replacement draft.')
  return { requestId: Number(row.request_id), paymentMethodId: Number(row.payment_method_id), destinationData: raw as Record<string, string>, expiresAt: asDate(row.expires_at) }
}

export async function clearReplacementDraft(requestId: number, telegramReference: string, env: ReplacementBotEnv): Promise<void> {
  await client(env)`select bot_actions_api.clear_replacement_draft(${requestId}::integer, ${telegramReference}::text)`
}

export async function confirmReplacement(
  requestId: number,
  telegramReference: string,
  paymentMethodId: number,
  destinationData: Record<string, string>,
  confirmationReference: string,
  env: ReplacementBotEnv,
): Promise<{ code: string; allocationId: number | null }> {
  const rows = await client(env)`select * from bot_actions_api.confirm_allocation_replacement(${requestId}::integer, ${telegramReference}::text, ${paymentMethodId}::integer, ${JSON.stringify(destinationData)}::jsonb, ${confirmationReference}::text)`
  const row = rows[0] as Record<string, unknown> | undefined
  return { code: String(row?.result_code ?? 'conflict'), allocationId: row?.replacement_allocation_id == null ? null : Number(row.replacement_allocation_id) }
}

export async function confirmReplacementForUser(
  userId: number,
  reference: string,
  paymentMethodId: number,
  destinationData: Record<string, string>,
  confirmationReference: string,
  env: ReplacementBotEnv,
): Promise<{ code: string; state: string | null }> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid_customer')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference)) throw new Error('invalid_reference')
  const rows = await client(env)`select * from bot_actions_api.confirm_allocation_replacement_for_customer_id(${userId}::integer, ${reference}::uuid, ${paymentMethodId}::integer, ${JSON.stringify(destinationData)}::jsonb, ${confirmationReference}::text)`
  const row = rows[0] as Record<string, unknown> | undefined
  return { code: String(row?.result_code ?? 'conflict'), state: row?.resulting_state == null ? null : String(row.resulting_state) }
}
