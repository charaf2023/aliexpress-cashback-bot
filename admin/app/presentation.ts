export const ADMIN_TIME_ZONE = 'Africa/Algiers'
export const ADMIN_TIME_ZONE_LABEL = 'Africa/Algiers'
export const EMPTY_VALUE = '\u{2014}'
export const MIDDLE_DOT = '\u{00B7}'
export const DASHBOARD_PARENT_CLAIMS_LABEL = 'Parent Cashback Claims'
export const ANALYTICS_CASHBACK_SCOPE_LABEL =
  `Counts include all currencies ${MIDDLE_DOT} monetary totals are USD only`

const EXACT_DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

export function formatAdminUsd(value: string | null | undefined): string {
  if (!value) return '$0.00'
  const match = EXACT_DECIMAL.exec(value)
  if (!match) return EMPTY_VALUE
  const negative = match[1] === '-'
  const fraction = match[3] ?? ''
  let cents = BigInt(match[2]) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))
  if ((fraction[2] ?? '0') >= '5') cents += 1n
  const formatted = `$${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
  return negative && cents !== 0n ? `-${formatted}` : formatted
}

export function formatAdminAmount(
  amount: string | null | undefined,
  currency: string | null | undefined,
): string {
  const normalizedCurrency = currency?.trim().toUpperCase() ?? ''
  const safeCurrency = /^[A-Z0-9]{3,12}$/.test(normalizedCurrency)
    ? normalizedCurrency
    : null
  if (!amount) {
    return safeCurrency ? `Unavailable (${safeCurrency})` : 'Unavailable'
  }
  if (!EXACT_DECIMAL.test(amount)) return EMPTY_VALUE
  if (safeCurrency === 'USD') return formatAdminUsd(amount)
  return safeCurrency ? `${amount} ${safeCurrency}` : `${amount} (currency unavailable)`
}

export function formatAdminDate(value: string | null | undefined): string {
  if (!value) return EMPTY_VALUE
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return EMPTY_VALUE
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ADMIN_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).format(parsed)
}

export type AdminStatusDomain =
  | 'claim'
  | 'cashback'
  | 'withdrawal'
  | 'allocation'
  | 'funding'
  | 'notification'

const STATUS_LABELS: Record<AdminStatusDomain, Readonly<Record<string, string>>> = {
  claim: {
    awaiting_order: 'Awaiting AliExpress',
    pending: 'Cashback tracking',
    cancelled: 'Not eligible',
    expired_unverified: 'Verification expired',
  },
  cashback: {
    pending: 'Pending settlement',
    settled_waiting_withdrawal: 'Settled - waiting for funding',
    available: 'Available to withdraw',
    reserved_for_withdrawal: 'Withdrawal in progress',
    paid: 'Paid',
    cancelled: 'Not eligible',
    reversed: 'Reversed',
  },
  withdrawal: {
    requested: 'Requested',
    processing: 'Processing',
    paid: 'Paid',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
    failed: 'Failed',
  },
  allocation: {
    pending: 'Pending',
    processing: 'Processing',
    paid: 'Paid',
    failed: 'Failed',
    cancelled: 'Cancelled',
  },
  funding: {
    draft: 'Draft',
    confirmed: 'Confirmed',
    cancelled: 'Cancelled',
  },
  notification: {
    pending: 'Pending delivery',
    sending: 'Sending',
    sent: 'Sent',
    failed: 'Delivery failed',
  },
}

export interface AdminStatusPresentation {
  label: string
  known: boolean
}

export function adminStatus(
  domain: AdminStatusDomain,
  value: string,
): AdminStatusPresentation {
  const label = STATUS_LABELS[domain][value]
  if (label) return { label, known: true }
  const safeValue = value.trim().replace(/[^a-z0-9_-]+/gi, ' ').slice(0, 48)
  return {
    label: safeValue ? `Unknown status (${safeValue})` : 'Unknown status',
    known: false,
  }
}

const EVENT_LABELS: Readonly<Record<string, string>> = {
  order_detected: 'Order detected',
  order_settled: 'Cashback settled',
  cashback_available: 'Cashback available',
  order_expired: 'Order verification expired',
  order_invalid: 'Cashback not eligible',
  withdrawal_paid: 'Withdrawal paid',
  withdrawal_failed: 'Withdrawal failed',
  withdrawal_rejected: 'Withdrawal rejected',
}

export function notificationEventLabel(value: string): string {
  return EVENT_LABELS[value] ?? adminStatus('notification', value).label
}

export function payoutMethodLabel(value: string): string {
  if (value === 'allocations') return 'Split allocation'
  if (value === 'usdt_wallet') return 'USDT Wallet'
  if (value === 'mobile_topup') return 'Mobile Top-up'
  return adminStatus('withdrawal', value).label
}
