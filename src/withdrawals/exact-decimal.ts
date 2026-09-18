const EXACT_USD_PATTERN = /^(?:0|[1-9]\d{0,17})(?:\.(\d{1,18}))?$/
const SCALE = 18
const SCALE_FACTOR = 10n ** BigInt(SCALE)

export function normalizeExactUsd(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('USD amount must be an exact decimal string.')
  }
  const normalized = value.trim()
  const match = EXACT_USD_PATTERN.exec(normalized)
  if (!match) {
    throw new Error('USD amount must use at most eighteen decimal places.')
  }
  const [whole, fraction = ''] = normalized.split('.')
  const canonicalFraction = fraction.replace(/0+$/, '')
  return canonicalFraction ? `${whole}.${canonicalFraction}` : whole
}

export function exactUsdToMinor(value: string): bigint {
  const normalized = normalizeExactUsd(value)
  const [whole, fraction = ''] = normalized.split('.')
  return BigInt(whole) * SCALE_FACTOR
    + BigInt(fraction.padEnd(SCALE, '0'))
}

export function exactUsdFromMinor(value: bigint): string {
  if (value < 0n) throw new Error('USD amount cannot be negative.')
  const whole = value / SCALE_FACTOR
  const fraction = (value % SCALE_FACTOR)
    .toString()
    .padStart(SCALE, '0')
    .replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}

export function addExactUsd(values: readonly string[]): string {
  return exactUsdFromMinor(
    values.reduce((total, value) => total + exactUsdToMinor(value), 0n),
  )
}

export function subtractExactUsd(left: string, right: string): string {
  const result = exactUsdToMinor(left) - exactUsdToMinor(right)
  if (result < 0n) throw new Error('Allocation exceeds the remaining amount.')
  return exactUsdFromMinor(result)
}

export function compareExactUsd(left: string, right: string): number {
  const difference = exactUsdToMinor(left) - exactUsdToMinor(right)
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

export function isPositiveExactUsd(value: string): boolean {
  return exactUsdToMinor(value) > 0n
}
