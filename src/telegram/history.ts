import { TELEGRAM_UI_SYMBOLS } from './ui-symbols'

export interface CustomerOrderHistoryItem {
  orderId: string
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

function maskIdentifier(value: string): string {
  const normalized = value.trim()
  return `${UI.bullets}${normalized.slice(-4)}`
}

function maskDestination(value: string): string {
  return maskIdentifier(value)
}

function orderStatusLabel(status: CustomerOrderItem['status'], amount?: string): string {
  const amountText = amount ? ` ${UI.middleDot} $${amount}` : ''
  if (status === 'pending') return `${UI.hourglass} Pending settlement${amountText}`
  if (status === 'waiting_for_funding') return `${UI.hourglass} Settled ${UI.middleDot} waiting for funding${amountText}`
  if (status === 'available') return `${UI.check} Ready to withdraw${amountText}`
  if (status === 'reserved_for_withdrawal') return `${UI.hourglass} Withdrawal in progress${amountText}`
  if (status === 'paid') return `${UI.check} Paid${amountText}`
  if (status === 'reversed') return `${UI.warning} Reversed`
  return `${UI.cross} Not eligible for cashback`
}

function summaryLines(summary: CustomerOrderHistoryItem['summary']): string[] {
  if (!summary) return []
  const lines = [' Order summary']
  if (summary.pending) lines.push(`${UI.hourglass} Pending settlement ${UI.middleDot} $${summary.pending}`)
  if (summary.waitingForFunding) lines.push(`${UI.hourglass} Settled ${UI.middleDot} waiting for funding ${UI.middleDot} $${summary.waitingForFunding}`)
  if (summary.available) lines.push(`${UI.check} Ready to withdraw ${UI.middleDot} $${summary.available}`)
  if (summary.reserved) lines.push(`${UI.hourglass} Withdrawal in progress ${UI.middleDot} $${summary.reserved}`)
  if (summary.paid) lines.push(`${UI.check} Paid ${UI.middleDot} $${summary.paid}`)
  return lines.length === 1 ? [] : lines
}

function renderOrderCard(order: CustomerOrderHistoryItem, index?: number, detail = false): string {
  const lines: string[] = []
  if (index !== undefined) lines.push(`#${index} \u00b7 ${maskIdentifier(order.orderId)}`)
  else lines.push(' Cashback Order', '', ` Order ID: ${order.orderId}`)
  lines.push(` ${detail ? 'Date: ' : ''}${order.date}`)
  const items = order.items ?? []
  if (items.length >= 2) {
    lines.push('', ` ${items.length} items`, '')
    items.forEach((item, itemIndex) => {
      const branch = itemIndex === items.length - 1 ? UI.boxLast : UI.boxBranch
      lines.push(`${branch} Item ${itemIndex + 1} ${UI.middleDot} ${orderStatusLabel(item.status, item.amount)}`)
    })
    lines.push('', ...summaryLines(order.summary))
  } else if (items.length === 1) {
    lines.push(orderStatusLabel(items[0].status, items[0].amount))
  } else if (order.status === 'awaiting_order') {
    lines.push(`${UI.hourglass} Waiting for AliExpress`, 'Purchase not reported yet')
  } else if (order.status === 'expired_unverified') {
    lines.push(`${UI.warning} Verification expired`)
  } else if (order.status === 'non_eligible') {
    lines.push(`${UI.cross} Not eligible for cashback`)
  }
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

export function renderCustomerOrderHistoryChunks(orders: readonly CustomerOrderHistoryItem[], maxLength = 3900): string[] {
  const cards = orders.map((order, index) => renderOrderCard(order, index + 1))
  return packHistoryCards('My Cashback Orders', cards, [
    ' Showing your most recent cashback orders.',
    '',
    ' Send /order <Order ID> for full details.',
  ], maxLength)
}

export function renderCustomerOrderHistory(orders: readonly CustomerOrderHistoryItem[]): string {
  return renderCustomerOrderHistoryChunks(orders).join('\n')
}

export function renderCustomerOrderDetail(order: CustomerOrderHistoryItem): string {
  return renderOrderCard(order, undefined, true)
}

function renderWithdrawalCard(withdrawal: CustomerWithdrawalHistoryItem, index: number): string {
  const status = withdrawal.status === 'paid'
    ? `${UI.check} Paid`
    : withdrawal.status === 'processing'
      ? `${UI.hourglass} Processing`
    : withdrawal.status === 'requested'
        ? `${UI.hourglass} Requested`
        : withdrawal.status === 'failed'
          ? `${UI.cross} Failed`
          : withdrawal.status === 'cancelled'
            ? `${UI.cross} Cancelled`
            : `${UI.cross} Rejected`
  const lines = [`#${index} ${UI.middleDot} $${withdrawal.amountUsd}`, status]
  if (withdrawal.allocations?.length) {
    withdrawal.allocations.forEach(allocation => {
      lines.push(`${allocation.method} ${UI.middleDot} $${allocation.amountUsd}`)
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

export function renderCustomerWithdrawalHistoryChunks(withdrawals: readonly CustomerWithdrawalHistoryItem[], maxLength = 3900): string[] {
  const cards = withdrawals.map((withdrawal, index) => renderWithdrawalCard(withdrawal, index + 1))
  return packHistoryCards('My Withdrawals', cards, [], maxLength)
}

export function renderCustomerWithdrawalHistory(withdrawals: readonly CustomerWithdrawalHistoryItem[]): string {
  return renderCustomerWithdrawalHistoryChunks(withdrawals).join('\n')
}
