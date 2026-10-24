/** Display-only projection. Actual cashback is determined from tracked provider orders. */
export function estimatedPrepurchaseCashbackUsd(input: {
  indicativePriceUsd: string | null
  ordinaryCommissionRateBps: number | null
  customerShareBps: number
}): string | null {
  const { indicativePriceUsd: price, ordinaryCommissionRateBps: rate, customerShareBps: share } = input
  if (!price || !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(price)
    || !Number.isSafeInteger(rate) || rate === null || rate <= 0 || rate > 10_000
    || !Number.isSafeInteger(share) || share <= 0 || share > 10_000) return null
  const [whole, fraction = ''] = price.split('.')
  const priceCents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0') || '0')
  if (priceCents <= 0n) return null
  // Round down to avoid overstating a provisional customer amount.
  const cents = priceCents * BigInt(rate) * BigInt(share) / 100_000_000n
  if (cents <= 0n) return null
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}
