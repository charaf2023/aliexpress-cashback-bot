const MIN_ALIEXPRESS_ORDER_ID_LENGTH = 10
const MAX_ALIEXPRESS_ORDER_ID_LENGTH = 30

export function parseAliExpressOrderId(value: string): string | null {
  const candidate = value.trim()

  if (
    candidate.length < MIN_ALIEXPRESS_ORDER_ID_LENGTH ||
    candidate.length > MAX_ALIEXPRESS_ORDER_ID_LENGTH ||
    !/^\d+$/.test(candidate)
  ) {
    return null
  }

  return candidate
}

export function isAliExpressOrderId(value: string): boolean {
  return parseAliExpressOrderId(value) !== null
}
