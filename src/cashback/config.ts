export const DEFAULT_CUSTOMER_COMMISSION_SHARE_PERCENT = '30'
export const DEFAULT_CUSTOMER_MIN_WITHDRAWAL_USD = '5'

const MAX_MINIMUM_WITHDRAWAL_INTEGER_DIGITS = 18
const MAX_MINIMUM_WITHDRAWAL_SCALE = 6

export interface CashbackBusinessEnv {
  CUSTOMER_COMMISSION_SHARE_PERCENT?: string
  CUSTOMER_MIN_WITHDRAWAL_USD?: string
}

export interface CashbackBusinessConfig {
  customerCommissionSharePercent: string
  customerCommissionShareBps: number
  customerMinimumWithdrawalUsd: string
}

function parseCommissionSharePercent(value: string): {
  percent: string
  basisPoints: number
} {
  const normalized = value.trim()
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(normalized)

  if (!match) {
    throw new Error(
      'CUSTOMER_COMMISSION_SHARE_PERCENT must be a percentage with no more than two decimal places.',
    )
  }

  const wholePercent = BigInt(match[1])
  const fractionalBasisPoints = BigInt(
    (match[2] ?? '').padEnd(2, '0') || '0',
  )
  const basisPoints = wholePercent * 100n + fractionalBasisPoints

  if (basisPoints <= 0n || basisPoints > 10_000n) {
    throw new Error(
      'CUSTOMER_COMMISSION_SHARE_PERCENT must be greater than 0 and at most 100.',
    )
  }

  return {
    percent: normalized,
    basisPoints: Number(basisPoints),
  }
}

function parsePositiveExactDecimal(
  value: string,
  variableName: string,
): string {
  const normalized = value.trim()
  const pattern = new RegExp(
    `^(?:0|[1-9]\\d{0,${MAX_MINIMUM_WITHDRAWAL_INTEGER_DIGITS - 1}})(?:\\.\\d{1,${MAX_MINIMUM_WITHDRAWAL_SCALE}})?$`,
  )

  if (!pattern.test(normalized) || !/[1-9]/.test(normalized)) {
    throw new Error(
      `${variableName} must be a positive exact decimal with at most ${MAX_MINIMUM_WITHDRAWAL_SCALE} decimal places.`,
    )
  }

  return normalized
}

export function getCashbackBusinessConfig(
  env: CashbackBusinessEnv,
): CashbackBusinessConfig {
  const share = parseCommissionSharePercent(
    env.CUSTOMER_COMMISSION_SHARE_PERCENT?.trim() ||
      DEFAULT_CUSTOMER_COMMISSION_SHARE_PERCENT,
  )
  const customerMinimumWithdrawalUsd = parsePositiveExactDecimal(
    env.CUSTOMER_MIN_WITHDRAWAL_USD?.trim() ||
      DEFAULT_CUSTOMER_MIN_WITHDRAWAL_USD,
    'CUSTOMER_MIN_WITHDRAWAL_USD',
  )

  return {
    customerCommissionSharePercent: share.percent,
    customerCommissionShareBps: share.basisPoints,
    customerMinimumWithdrawalUsd,
  }
}
