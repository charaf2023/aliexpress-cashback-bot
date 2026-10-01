const MAX_MINIMUM_WITHDRAWAL_INTEGER_DIGITS = 18
const MAX_MINIMUM_WITHDRAWAL_SCALE = 6

export type CashbackBusinessEnv = DatabaseEnv

export interface CashbackBusinessConfig {
  customerCommissionSharePercent: string
  customerCommissionShareBps: number
  customerMinimumWithdrawalUsd: string
  customerCommissionShareVersionId: number
  minimumWithdrawalVersionId: number
}

function parseCommissionSharePercent(value: string): {
  percent: string
  basisPoints: number
} {
  const normalized = value.trim()
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(normalized)

  if (!match) {
    throw new Error(
      'Customer share setting must be a percentage with no more than two decimal places.',
    )
  }

  const wholePercent = BigInt(match[1])
  const fractionalBasisPoints = BigInt(
    (match[2] ?? '').padEnd(2, '0') || '0',
  )
  const basisPoints = wholePercent * 100n + fractionalBasisPoints

  if (basisPoints <= 0n || basisPoints > 10_000n) {
    throw new Error(
      'Customer share setting must be greater than 0 and at most 100 percent.',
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

export async function getCashbackBusinessConfig(
  env: CashbackBusinessEnv,
  database?: ReturnType<typeof createDatabase>,
): Promise<CashbackBusinessConfig> {
  const db = database ?? createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select setting_code, numeric_value::text as numeric_value, integer_value, version_id
    from admin_actions_api.business_setting_current_safe
  `)
  const byCode = new Map(result.rows.map(row => [String(row.setting_code), row]))
  const shareRow = byCode.get('customer_share_bps')
  const minimumRow = byCode.get('minimum_withdrawal_usd')
  if (!shareRow || !minimumRow) throw new Error('Required business settings are unavailable.')
  const rawBps = shareRow.integer_value
  const bps = typeof rawBps === 'number' ? rawBps : Number(rawBps)
  const share = parseCommissionSharePercent(`${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}`)
  const customerMinimumWithdrawalUsd = parsePositiveExactDecimal(String(minimumRow.numeric_value), 'minimum withdrawal setting')
  const shareVersionId = Number(shareRow.version_id)
  const minimumVersionId = Number(minimumRow.version_id)
  if (!Number.isSafeInteger(shareVersionId) || shareVersionId < 1 || !Number.isSafeInteger(minimumVersionId) || minimumVersionId < 1) {
    throw new Error('Business setting version is invalid.')
  }
  return {
    customerCommissionSharePercent: share.percent,
    customerCommissionShareBps: share.basisPoints,
    customerMinimumWithdrawalUsd,
    customerCommissionShareVersionId: shareVersionId,
    minimumWithdrawalVersionId: minimumVersionId,
  }
}
import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
