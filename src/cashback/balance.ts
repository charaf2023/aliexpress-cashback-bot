import { eq, sql } from 'drizzle-orm'
import {
  getCashbackBusinessConfig,
  type CashbackBusinessEnv,
} from './config'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { cashbackClaims, cashbackItems } from '../db/schema'

export type CashbackBalanceEnv = DatabaseEnv & CashbackBusinessEnv

export interface UserUsdCashbackBalance {
  pendingUsd: string
  waitingForFundingUsd: string
  availableUsd: string
  reservedForWithdrawalUsd: string
  paidUsd: string
  minimumWithdrawalUsd: string
  canRequestWithdrawal: boolean
  remainingToMinimumUsd: string
  excludedNonUsdItemCount: number
}

function normalizeUserId(userId: number): number {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('A valid internal user ID is required.')
  }

  return userId
}

export function normalizeExactDecimalResult(
  value: unknown,
  fallback: string,
): string {
  if (value === null || value === undefined) {
    return fallback
  }

  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new Error('A monetary aggregate cannot be negative.')
    }
    return value.toString()
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      throw new Error('A monetary aggregate has an invalid runtime type.')
    }
    return String(value)
  }

  if (typeof value !== 'string') {
    throw new Error('A monetary aggregate has an invalid runtime type.')
  }

  const normalized = value.trim()
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    throw new Error('A monetary aggregate is not an exact decimal.')
  }

  return normalized
}

export async function getUserUsdCashbackBalance(
  userId: number,
  env: CashbackBalanceEnv,
): Promise<UserUsdCashbackBalance> {
  const normalizedUserId = normalizeUserId(userId)
  const db = createDatabase(env)
  const business = await getCashbackBusinessConfig(env, db)
  const minimumWithdrawalUsd = business.customerMinimumWithdrawalUsd
  const availableExpression = sql`coalesce(sum(case
    when ${cashbackItems.sourceCurrency} = 'USD'
      and ${cashbackItems.state} = 'available'
      and ${cashbackItems.cashbackAmount} is not null
    then ${cashbackItems.cashbackAmount}
    else 0::numeric
  end), 0::numeric)`
  const [balance] = await db
    .select({
      pendingUsd: sql<string>`coalesce(sum(case
        when ${cashbackItems.sourceCurrency} = 'USD'
          and ${cashbackItems.state} = 'pending'
          and ${cashbackItems.cashbackAmount} is not null
        then ${cashbackItems.cashbackAmount}
        else 0::numeric
      end), 0::numeric)::text`,
      waitingForFundingUsd: sql<string>`coalesce(sum(case
        when ${cashbackItems.sourceCurrency} = 'USD'
          and ${cashbackItems.state} = 'settled_waiting_withdrawal'
          and ${cashbackItems.cashbackAmount} is not null
        then ${cashbackItems.cashbackAmount}
        else 0::numeric
      end), 0::numeric)::text`,
      availableUsd: sql<string>`${availableExpression}::text`,
      reservedForWithdrawalUsd: sql<string>`coalesce(sum(case
        when ${cashbackItems.sourceCurrency} = 'USD'
          and ${cashbackItems.state} = 'reserved_for_withdrawal'
          and ${cashbackItems.cashbackAmount} is not null
        then ${cashbackItems.cashbackAmount}
        else 0::numeric
      end), 0::numeric)::text`,
      paidUsd: sql<string>`coalesce(sum(case
        when ${cashbackItems.sourceCurrency} = 'USD'
          and ${cashbackItems.state} = 'paid'
          and ${cashbackItems.cashbackAmount} is not null
        then ${cashbackItems.cashbackAmount}
        else 0::numeric
      end), 0::numeric)::text`,
      canRequestWithdrawal: sql<boolean>`${availableExpression} >= cast(${minimumWithdrawalUsd} as numeric)`,
      remainingToMinimumUsd: sql<string>`greatest(
        cast(${minimumWithdrawalUsd} as numeric) - ${availableExpression},
        0
      )::text`,
      excludedNonUsdItemCount: sql<number>`count(*) filter (
        where ${cashbackItems.sourceCurrency} is not null
          and ${cashbackItems.sourceCurrency} <> 'USD'
      )::integer`,
    })
    .from(cashbackClaims)
    .leftJoin(
      cashbackItems,
      eq(cashbackItems.claimId, cashbackClaims.id),
    )
    .where(eq(cashbackClaims.userId, normalizedUserId))

  return {
    pendingUsd: normalizeExactDecimalResult(
      balance?.pendingUsd,
      '0',
    ),
    waitingForFundingUsd: normalizeExactDecimalResult(
      balance?.waitingForFundingUsd,
      '0',
    ),
    availableUsd: normalizeExactDecimalResult(
      balance?.availableUsd,
      '0',
    ),
    reservedForWithdrawalUsd: normalizeExactDecimalResult(
      balance?.reservedForWithdrawalUsd,
      '0',
    ),
    paidUsd: normalizeExactDecimalResult(balance?.paidUsd, '0'),
    minimumWithdrawalUsd: normalizeExactDecimalResult(
      minimumWithdrawalUsd,
      '0',
    ),
    canRequestWithdrawal: balance?.canRequestWithdrawal ?? false,
    remainingToMinimumUsd: normalizeExactDecimalResult(
      balance?.remainingToMinimumUsd,
      minimumWithdrawalUsd,
    ),
    excludedNonUsdItemCount:
      balance?.excludedNonUsdItemCount ?? 0,
  }
}

export function formatUsdForDisplay(value: string): string {
  const normalized = value.trim()
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized)

  if (!match) {
    throw new Error('USD amount could not be formatted.')
  }

  const whole = BigInt(match[1])
  const fraction = match[2] ?? ''
  let cents =
    whole * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))

  if ((fraction[2] ?? '0') >= '5') {
    cents += 1n
  }

  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

function canonicalizeExactDecimal(value: string): string {
  const normalized = value.trim()
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized)

  if (!match) {
    throw new Error('Exact decimal amount is invalid.')
  }

  const whole = match[1].replace(/^0+(?=\d)/, '')
  const fraction = (match[2] ?? '').replace(/0+$/, '')

  return fraction.length > 0 ? `${whole}.${fraction}` : whole
}

export function exactDecimalAmountsEqual(
  left: string,
  right: string,
): boolean {
  return canonicalizeExactDecimal(left) === canonicalizeExactDecimal(right)
}
