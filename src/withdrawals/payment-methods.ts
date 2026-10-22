import { and, asc, eq } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  withdrawalPaymentMethods,
  type WithdrawalPaymentMethod,
} from '../db/schema'
import {
  compareExactUsd,
  isPositiveExactUsd,
  normalizeExactUsd,
} from './exact-decimal'
import { parseMethodPresentation, type WithdrawalMethodPresentation } from './method-presentation'

export const SUPPORTED_DESTINATION_TYPES = [
  'usdt_wallet',
  'mobile_topup',
  'manual_payout',
] as const
export type SupportedDestinationType =
  typeof SUPPORTED_DESTINATION_TYPES[number]

export interface CustomerPaymentMethod {
  id: number
  code: string
  displayName: string
  payoutCurrency: string
  displayOrder: number
  minimumAllocationUsd: string
  maximumAllocationUsd: string | null
  destinationType: SupportedDestinationType
  customerInstructions: string
  presentation: WithdrawalMethodPresentation
  presentationRevision: number
}

function isSupportedDestinationType(
  value: string,
): value is SupportedDestinationType {
  return (SUPPORTED_DESTINATION_TYPES as readonly string[]).includes(value)
}

function toCustomerMethod(
  method: WithdrawalPaymentMethod,
): CustomerPaymentMethod | null {
  if (!method.enabled || !isSupportedDestinationType(method.destinationType)) {
    return null
  }
  if (
    !/^[a-z][a-z0-9_]{1,31}$/.test(method.code)
    || method.displayName.trim().length === 0
    || /[\u0000-\u001f\u007f]/.test(method.displayName)
    || !/^[A-Z0-9]{3,12}$/.test(method.payoutCurrency)
    || method.destinationType === 'manual_payout' && !['USD', 'DZD'].includes(method.payoutCurrency)
  ) {
    return null
  }
  const presentation = parseMethodPresentation(method.customerPresentation, method.destinationType)
  if (!presentation) return null
  try {
    const minimum = normalizeExactUsd(method.minimumAllocationUsd)
    const maximum = method.maximumAllocationUsd === null
      ? null
      : normalizeExactUsd(method.maximumAllocationUsd)
    if (
      !isPositiveExactUsd(minimum)
      || (maximum !== null && compareExactUsd(maximum, minimum) < 0)
    ) {
      return null
    }
    return {
      id: method.id,
      code: method.code,
      displayName: method.displayName.trim(),
      payoutCurrency: method.payoutCurrency,
      displayOrder: method.displayOrder,
      minimumAllocationUsd: minimum,
      maximumAllocationUsd: maximum,
      destinationType: method.destinationType,
      customerInstructions: method.customerInstructions.trim(),
      presentation,
      presentationRevision: method.customerPresentationRevision,
    }
  } catch {
    return null
  }
}

export async function listEnabledPaymentMethods(
  env: DatabaseEnv,
): Promise<CustomerPaymentMethod[]> {
  const db = createDatabase(env)
  const rows = await db
    .select()
    .from(withdrawalPaymentMethods)
    .where(eq(withdrawalPaymentMethods.enabled, true))
    .orderBy(
      asc(withdrawalPaymentMethods.displayOrder),
      asc(withdrawalPaymentMethods.id),
    )
  return rows
    .map(toCustomerMethod)
    .filter((method): method is CustomerPaymentMethod => method !== null)
}

export async function getEnabledPaymentMethod(
  id: number,
  env: DatabaseEnv,
): Promise<CustomerPaymentMethod | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const db = createDatabase(env)
  const [row] = await db
    .select()
    .from(withdrawalPaymentMethods)
    .where(and(
      eq(withdrawalPaymentMethods.id, id),
      eq(withdrawalPaymentMethods.enabled, true),
    ))
    .limit(1)
  return row ? toCustomerMethod(row) : null
}

export async function getEnabledPaymentMethodByCode(
  code: string,
  env: DatabaseEnv,
): Promise<CustomerPaymentMethod | null> {
  const db = createDatabase(env)
  const [row] = await db
    .select()
    .from(withdrawalPaymentMethods)
    .where(and(
      eq(withdrawalPaymentMethods.code, code),
      eq(withdrawalPaymentMethods.enabled, true),
    ))
    .limit(1)
  return row ? toCustomerMethod(row) : null
}
