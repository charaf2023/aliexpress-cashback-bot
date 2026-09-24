import type { TelegramInlineKeyboardMarkup } from '../telegram/types'

export type CustomerNotification =
  | { kind: 'order_detected'; orderSuffix: string; amount?: string }
  | { kind: 'settled'; orderSuffix: string; amount: string }
  | { kind: 'available'; orderSuffix: string; amount: string; partial?: boolean }
  | { kind: 'expired'; orderSuffix: string }
  | { kind: 'invalid'; orderSuffix: string }
  | { kind: 'withdrawal_replacement_requested'; amount: string; replacementRequestId: number }
  | { kind: 'withdrawal_paid' | 'withdrawal_failed' | 'withdrawal_rejected'; amount: string; method?: string }

const nav = {
  orders: 'nav:orders', balance: 'nav:balance', withdraw: 'nav:withdraw',
  withdrawals: 'nav:withdrawals', home: 'nav:home',
} as const

const ordersKeyboard: TelegramInlineKeyboardMarkup = { inline_keyboard: [
  [{ text: '\u2705 My Orders', callback_data: nav.orders }, { text: 'Balance', callback_data: nav.balance }],
  [{ text: 'Main Menu', callback_data: nav.home }],
] }
const availableKeyboard: TelegramInlineKeyboardMarkup = { inline_keyboard: [
  [{ text: 'Withdraw', callback_data: nav.withdraw }, { text: 'Balance', callback_data: nav.balance }],
  [{ text: '\u2705 My Orders', callback_data: nav.orders }, { text: 'Main Menu', callback_data: nav.home }],
] }
const withdrawalKeyboard: TelegramInlineKeyboardMarkup = { inline_keyboard: [
  [{ text: '\u23F3 Withdrawals', callback_data: nav.withdrawals }, { text: 'Balance', callback_data: nav.balance }],
  [{ text: 'Main Menu', callback_data: nav.home }],
] }

export function renderNotification(payload: CustomerNotification): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  if (payload.kind === 'order_detected') return { text: `\u2705 Order detected\n\nOrder ••••${payload.orderSuffix}\n\nYour AliExpress purchase was found and cashback is now being tracked.${payload.amount ? `\n\n\u23F3 Pending cashback: $${payload.amount}` : ''}`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'settled') return { text: `\u2705 Cashback settled\n\nOrder ••••${payload.orderSuffix}\n\nAliExpress has completed settlement for this cashback.\n\nAmount waiting for funding: $${payload.amount}\n\nIt will become withdrawable after the affiliate funds are received and confirmed.`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'available') return { text: `${payload.partial ? 'Part of your cashback is ready' : 'Cashback ready to withdraw'}\n\nOrder ••••${payload.orderSuffix}\n\nNewly available: $${payload.amount}\n\n${payload.partial ? 'The remaining items are still being processed.' : 'Your cashback can now be withdrawn.'}`, replyMarkup: availableKeyboard }
  if (payload.kind === 'expired') return { text: `\u26A0\uFE0F Order verification expired\n\nOrder ••••${payload.orderSuffix}\n\nAliExpress did not report this purchase within the verification period.\n\nYou can check the order anytime in My Orders.`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'invalid') return { text: `\u274C Cashback not eligible\n\nOrder ••••${payload.orderSuffix}\n\nAliExpress marked this purchase as not eligible for cashback.`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'withdrawal_replacement_requested') return { text: `We couldn’t complete one part of your withdrawal.\n\nAmount needing a new payout method: $${payload.amount}\n\nChoose a new enabled payment method. Your amount is fixed and your cashback remains reserved.`, replyMarkup: { inline_keyboard: [[{ text: 'Choose replacement method', callback_data: `replace:start:${payload.replacementRequestId}` }], [{ text: 'Cancel', callback_data: `replace:cancel:${payload.replacementRequestId}` }]] } }
  const title = payload.kind === 'withdrawal_paid' ? '\u2705 Withdrawal paid' : payload.kind === 'withdrawal_failed' ? '\u274C Withdrawal failed' : '\u274C Withdrawal rejected'
  const body = payload.kind === 'withdrawal_paid' ? 'Your withdrawal has been marked as paid.' : payload.kind === 'withdrawal_failed' ? 'Your withdrawal could not be completed.\n\nCheck My Withdrawals for the latest status.' : 'Check My Withdrawals for the latest status.'
  return { text: `${title}\n\nAmount: $${payload.amount}${payload.method ? `\nMethod: ${payload.method}` : ''}\n\n${body}`, replyMarkup: withdrawalKeyboard }
}
