import { TELEGRAM_UI_SYMBOLS } from './ui-symbols'
import { t, type CustomerLocale } from '../i18n/customer'
import { formatUsdForDisplay } from '../cashback/balance'

export interface CustomerOrderHistoryItem {
  orderId: string
  webReference?: string
  date: string
  status:
    | 'pending'
    | 'waiting_for_funding'
    | 'available'
    | 'paid'
    | 'mixed'
    | 'awaiting_order'
    | 'expired_unverified'
    | 'non_eligible'
    | 'reserved_for_withdrawal'
    | 'reversed'
  amount?: string
  pendingAmount?: string
  availableAmount?: string
  itemCount?: number
  items?: CustomerOrderItem[]
  summary?: {
    estimated?: string
    pending?: string
    waitingForFunding?: string
    available?: string
    reserved?: string
    paid?: string
  }
}

export interface CustomerOrderItem {
  status:
    | 'pending'
    | 'waiting_for_funding'
    | 'available'
    | 'reserved_for_withdrawal'
    | 'paid'
    | 'non_eligible'
    | 'reversed'
  amount?: string
  estimatedAmount?: string
  /** Provider lifecycle is reduced server-side; raw provider values never leave this reader. */
  receiptConfirmed?: boolean
}

export interface CustomerWithdrawalHistoryItem {
  amountUsd: string
  status: 'requested' | 'processing' | 'paid' | 'rejected' | 'cancelled' | 'failed'
  method: string
  network?: string
  destination: string
  requestedDate: string
  allocations?: Array<{ method:string;amountUsd:string;destination:string;context?:string }>
}

/**
 * Customer-history symbols are deliberately expressed as code-point escapes.
 * This keeps the renderer independent of the source file/editor encoding.
 */
export const CUSTOMER_HISTORY_UI = TELEGRAM_UI_SYMBOLS

const UI = TELEGRAM_UI_SYMBOLS

function maskDestination(value: string): string {
  const normalized = value.trim()
  return `${UI.bullets}${normalized.slice(-4)}`
}

function orderStatusLabel(locale: CustomerLocale, status: CustomerOrderItem['status'], amount?: string): string {
  const amountText = amount ? ` ${UI.middleDot} $${formatUsdForDisplay(amount)}` : ''
  if (status === 'pending') return `${t(locale, 'orders.status.pending')}${amountText}`
  if (status === 'waiting_for_funding') return `${t(locale, 'orders.status.waiting')}${amountText}`
  if (status === 'available') return `${t(locale, 'orders.status.available')}${amountText}`
  if (status === 'reserved_for_withdrawal') return `${t(locale, 'orders.status.reserved')}${amountText}`
  if (status === 'paid') return `${t(locale, 'orders.status.paid')}${amountText}`
  if (status === 'reversed') return t(locale, 'orders.status.reversed')
  return t(locale, 'orders.status.ineligible')
}

function summaryLines(locale: CustomerLocale, summary: CustomerOrderHistoryItem['summary']): string[] {
  if (!summary) return []
  const lines = [t(locale, 'orders.summary')]
  if (summary.estimated) lines.push(`${t(locale, 'orders.status.estimated')} ${UI.middleDot} $${formatUsdForDisplay(summary.estimated)}`)
  if (summary.pending) lines.push(`${t(locale, 'orders.status.pending')} ${UI.middleDot} $${formatUsdForDisplay(summary.pending)}`)
  if (summary.waitingForFunding) lines.push(`${t(locale, 'orders.status.waiting')} ${UI.middleDot} $${formatUsdForDisplay(summary.waitingForFunding)}`)
  if (summary.available) lines.push(`${t(locale, 'orders.status.available')} ${UI.middleDot} $${formatUsdForDisplay(summary.available)}`)
  if (summary.reserved) lines.push(`${t(locale, 'orders.status.reserved')} ${UI.middleDot} $${formatUsdForDisplay(summary.reserved)}`)
  if (summary.paid) lines.push(`${t(locale, 'orders.status.paid')} ${UI.middleDot} $${formatUsdForDisplay(summary.paid)}`)
  return lines.length === 1 ? [] : lines
}

function renderOrderCard(locale: CustomerLocale, order: CustomerOrderHistoryItem, index?: number, detail = false): string {
  const lines: string[] = []
  if (index !== undefined) lines.push(`#${index} \u00b7 ${order.orderId}`)
  else lines.push(t(locale, 'orders.order'), '', `${t(locale, 'orders.ali')} ${UI.middleDot} ${order.orderId}`)
  lines.push(detail ? t(locale, 'orders.date', { date: order.date }) : order.date)
  const items = order.items ?? []
  if (items.length >= 2) {
    lines.push('', t(locale, 'orders.items', { count: items.length }), '')
    items.forEach((item, itemIndex) => {
      const branch = itemIndex === items.length - 1 ? UI.boxLast : UI.boxBranch
      lines.push(`${branch} ${t(locale, 'orders.item', { number: itemIndex + 1 })} ${UI.middleDot} ${orderStatusLabel(locale, item.status, item.amount)}`)
      if (item.estimatedAmount) lines.push(`${UI.boxBranch} ${t(locale, 'orders.status.estimated')} ${UI.middleDot} $${formatUsdForDisplay(item.estimatedAmount)}`)
    })
    lines.push('', ...summaryLines(locale, order.summary))
  } else if (items.length === 1) {
    lines.push(orderStatusLabel(locale, items[0].status, items[0].amount))
    if (items[0].estimatedAmount) lines.push(`${t(locale, 'orders.status.estimated')} ${UI.middleDot} $${formatUsdForDisplay(items[0].estimatedAmount)}`)
  } else if (order.status === 'awaiting_order') {
    lines.push(t(locale, 'orders.status.awaiting'))
  } else if (order.status === 'expired_unverified') {
    lines.push(t(locale, 'orders.status.expired'))
  } else if (order.status === 'non_eligible') {
    lines.push(t(locale, 'orders.status.ineligible'))
  }
  if (order.summary?.estimated) lines.push('', t(locale, 'orders.estimate_note'))
  return lines.join('\n')
}

function packHistoryCards(title: string, cards: string[], footer: string[], maxLength: number): string[] {
  if (cards.length === 0) return [`${title}\n\n${footer.join('\n')}`]
  const chunks: string[] = []
  let current = title
  cards.forEach((card, index) => {
    const candidate = `${current}\n\n${card}${index < cards.length - 1 ? `\n${UI.heavyLine}` : ''}`
    if (current !== title && candidate.length > maxLength) {
      chunks.push(current)
      current = card
    } else {
      current = candidate
    }
  })
  current = `${current}\n\n${footer.join('\n')}`
  if (current.length <= maxLength || chunks.length === 0) chunks.push(current)
  else chunks.push(current)
  return chunks
}

export function renderCustomerOrderHistoryChunks(orders: readonly CustomerOrderHistoryItem[], locale: CustomerLocale = 'en', maxLength = 3900): string[] {
  if (orders.length === 0) return [t(locale, 'orders.empty')]
  const cards = orders.map((order, index) => renderOrderCard(locale, order, index + 1))
  return packHistoryCards(t(locale, 'orders.title'), cards, [
    t(locale, 'orders.recent'),
    t(locale, 'orders.detail_hint'),
  ], maxLength)
}

export function renderCustomerOrderHistory(orders: readonly CustomerOrderHistoryItem[], locale: CustomerLocale = 'en'): string {
  return renderCustomerOrderHistoryChunks(orders, locale).join('\n')
}

export function renderCustomerOrderDetail(order: CustomerOrderHistoryItem, locale: CustomerLocale = 'en'): string {
  return renderOrderCard(locale, order, undefined, true)
}

function renderWithdrawalCard(locale: CustomerLocale, withdrawal: CustomerWithdrawalHistoryItem, index: number): string {
  const status = t(locale, `withdraw.status.${withdrawal.status}` as Parameters<typeof t>[1])
  const lines = [`#${index} ${UI.middleDot} $${formatUsdForDisplay(withdrawal.amountUsd)}`, status]
  if (withdrawal.allocations?.length) {
    withdrawal.allocations.forEach(allocation => {
      lines.push(`${allocation.method} ${UI.middleDot} $${formatUsdForDisplay(allocation.amountUsd)}`)
      lines.push(`${allocation.context ? `${allocation.context} ${UI.middleDot} ` : ''}${maskDestination(allocation.destination)}`)
    })
  } else if (withdrawal.method === 'usdt_wallet') {
    lines.push(`USDT ${UI.middleDot} ${withdrawal.network ?? 'Network'}`)
    lines.push(`Wallet ${UI.middleDot} ${maskDestination(withdrawal.destination)}`)
  } else {
    lines.push('Mobile Top-up')
    lines.push(`Number ${UI.middleDot} ${maskDestination(withdrawal.destination)}`)
  }
  lines.push(` ${withdrawal.requestedDate}`)
  return lines.join('\n')
}

export function renderCustomerWithdrawalHistoryChunks(withdrawals: readonly CustomerWithdrawalHistoryItem[], locale: CustomerLocale = 'en', maxLength = 3900): string[] {
  if (withdrawals.length === 0) return [t(locale, 'withdraw.history_empty')]
  const cards = withdrawals.map((withdrawal, index) => renderWithdrawalCard(locale, withdrawal, index + 1))
  return packHistoryCards(t(locale, 'withdraw.history_title'), cards, [], maxLength)
}

export function renderCustomerWithdrawalHistory(withdrawals: readonly CustomerWithdrawalHistoryItem[], locale: CustomerLocale = 'en'): string {
  return renderCustomerWithdrawalHistoryChunks(withdrawals, locale).join('\n')
}
