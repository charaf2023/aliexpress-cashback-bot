export const CONFIRMED_UNPAID_FAILURE_CATEGORIES = [
  'provider_rejected',
  'invalid_destination',
  'customer_unreachable',
  'transfer_not_initiated',
  'provider_cancelled',
  'technical_failure_confirmed_unpaid',
  'other_confirmed_unpaid',
] as const

export type ConfirmedUnpaidFailureCategory =
  typeof CONFIRMED_UNPAID_FAILURE_CATEGORIES[number]

export const CONFIRMED_UNPAID_FAILURE_LABELS:
Record<ConfirmedUnpaidFailureCategory, string> = {
  provider_rejected: 'Provider rejected before delivery',
  invalid_destination: 'Invalid destination confirmed before delivery',
  customer_unreachable: 'Customer destination unavailable; nothing delivered',
  transfer_not_initiated: 'Transfer was not initiated',
  provider_cancelled: 'Provider confirmed cancellation without delivery',
  technical_failure_confirmed_unpaid: 'Technical failure confirmed unpaid',
  other_confirmed_unpaid: 'Other confirmed-unpaid outcome',
}

export function isConfirmedUnpaidFailureCategory(
  value: string,
): value is ConfirmedUnpaidFailureCategory {
  return (CONFIRMED_UNPAID_FAILURE_CATEGORIES as readonly string[]).includes(value)
}
