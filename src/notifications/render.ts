import { t, type CustomerLocale } from '../i18n/customer'
import { formatUsdForDisplay } from '../cashback/balance'
import type { TelegramInlineKeyboardMarkup } from '../telegram/types'
import {
  parseCustomerNotification,
  renderCustomerNotification,
  type CustomerNotificationPayload,
} from './catalog'

export type CustomerNotification = CustomerNotificationPayload
  | { kind: 'order_detected'; orderSuffix: string; amount?: string }
  | { kind: 'settled'; orderSuffix: string; amount: string }
  | { kind: 'available'; orderSuffix: string; amount: string; partial?: boolean }
  | { kind: 'expired'; orderSuffix: string }
  | { kind: 'invalid'; orderSuffix: string }
  | { kind: 'withdrawal_replacement_requested'; amount: string; replacementRequestId: number }
  | { kind: 'withdrawal_paid' | 'withdrawal_failed' | 'withdrawal_rejected'; amount: string; method?: string }

export function renderLifecycleNotification(eventType: string, payload: unknown, locale: CustomerLocale = 'ar') {
  const parsed = parseCustomerNotification(eventType, payload)
  if (!parsed) return null
  return { eventType: parsed.eventType, ...renderCustomerNotification(parsed, locale) }
}

const nav = {
  orders: 'nav:orders', balance: 'nav:balance', withdraw: 'nav:withdraw',
} as const

function usd(value: string): string {
  return `$${formatUsdForDisplay(value)}`
}

function ordersKeyboard(locale: CustomerLocale): TelegramInlineKeyboardMarkup {
  return { inline_keyboard: [[
    { text: t(locale, 'keyboard.orders'), callback_data: nav.orders },
    { text: t(locale, 'keyboard.cashback'), callback_data: nav.balance },
  ]] }
}

function availableKeyboard(locale: CustomerLocale): TelegramInlineKeyboardMarkup {
  return { inline_keyboard: [[
    { text: t(locale, 'keyboard.withdraw'), callback_data: nav.withdraw },
    { text: t(locale, 'keyboard.cashback'), callback_data: nav.balance },
  ], [{ text: t(locale, 'keyboard.orders'), callback_data: nav.orders }]] }
}

function withdrawalKeyboard(locale: CustomerLocale): TelegramInlineKeyboardMarkup {
  return { inline_keyboard: [[{
    text: t(locale, 'keyboard.cashback'),
    callback_data: nav.balance,
  }]] }
}

export function renderNotification(payload: CustomerNotification, locale: CustomerLocale = 'ar'): { text: string; replyMarkup: TelegramInlineKeyboardMarkup } {
  if (!['settled', 'available', 'expired', 'invalid', 'withdrawal_replacement_requested'].includes(payload.kind)) {
    const parsed = parseCustomerNotification(payload.kind, payload)
    if (!parsed) throw new Error('notification_payload_invalid')
    const rendered = renderCustomerNotification(parsed, locale)
    const replacementRequestId = 'replacementRequestId' in parsed.payload ? parsed.payload.replacementRequestId : undefined
    const replyMarkup = parsed.eventType === 'payout_destination_replacement_required' && replacementRequestId
      ? { inline_keyboard: [[{ text: t(locale, 'notification.choose_replacement'), callback_data: `replace:start:${replacementRequestId}` }], [{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${replacementRequestId}` }]] }
      : parsed.eventType === 'cashback_available' ? availableKeyboard(locale)
        : parsed.eventType.startsWith('order_') || parsed.eventType.startsWith('cashback_') ? ordersKeyboard(locale)
          : withdrawalKeyboard(locale)
    return { text: `${rendered.title}\n\n${rendered.body}`, replyMarkup }
  }
  if (payload.kind === 'order_detected') {
    const amount = payload.amount ? t(locale, 'notification.amount_pending', { amount: usd(payload.amount) }) : ''
    return { text: t(locale, 'notification.order_detected', { order: payload.orderSuffix, amount }), replyMarkup: ordersKeyboard(locale) }
  }
  if (payload.kind === 'settled') return { text: t(locale, 'notification.settled', { order: payload.orderSuffix, amount: usd(payload.amount) }), replyMarkup: ordersKeyboard(locale) }
  if (payload.kind === 'available') return { text: t(locale, payload.partial ? 'notification.available_partial' : 'notification.available', { order: payload.orderSuffix, amount: usd(payload.amount) }), replyMarkup: availableKeyboard(locale) }
  if (payload.kind === 'expired') return { text: t(locale, 'notification.expired', { order: payload.orderSuffix }), replyMarkup: ordersKeyboard(locale) }
  if (payload.kind === 'invalid') return { text: t(locale, 'notification.invalid', { order: payload.orderSuffix }), replyMarkup: ordersKeyboard(locale) }
  if (payload.kind === 'withdrawal_replacement_requested') return { text: t(locale, 'notification.replacement', { amount: usd(payload.amount) }), replyMarkup: { inline_keyboard: [[{ text: t(locale, 'notification.choose_replacement'), callback_data: `replace:start:${payload.replacementRequestId}` }], [{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${payload.replacementRequestId}` }]] } }
  if (payload.kind !== 'withdrawal_paid' && payload.kind !== 'withdrawal_failed' && payload.kind !== 'withdrawal_rejected') throw new Error('notification_payload_invalid')
  const key = payload.kind === 'withdrawal_paid' ? 'notification.withdrawal_paid' : payload.kind === 'withdrawal_failed' ? 'notification.withdrawal_failed' : 'notification.withdrawal_rejected'
  return { text: t(locale, key, { amount: usd(payload.amount), method: payload.method ? `\n${payload.method}` : '' }), replyMarkup: withdrawalKeyboard(locale) }
  /* Legacy renderer retained temporarily below while Phase 3J.1A snapshots are updated.
  if (payload.kind === 'order_detected') return { text: `\u2705 Order detected\n\nOrder ••••${payload.orderSuffix}\n\nYour AliExpress purchase was found and cashback is now being tracked.${payload.amount ? `\n\n\u23F3 Pending cashback: $${payload.amount}` : ''}`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'settled') return { text: `\u2705 Cashback settled\n\nOrder ••••${payload.orderSuffix}\n\nAliExpress has completed settlement for this cashback.\n\nAmount waiting for funding: $${payload.amount}\n\nIt will become withdrawable after the affiliate funds are received and confirmed.`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'available') return { text: `${payload.partial ? 'Part of your cashback is ready' : 'Cashback ready to withdraw'}\n\nOrder ••••${payload.orderSuffix}\n\nNewly available: $${payload.amount}\n\n${payload.partial ? 'The remaining items are still being processed.' : 'Your cashback can now be withdrawn.'}`, replyMarkup: availableKeyboard }
  if (payload.kind === 'expired') return { text: `\u26A0\uFE0F Order verification expired\n\nOrder ••••${payload.orderSuffix}\n\nAliExpress did not report this purchase within the verification period.\n\nYou can check the order anytime in My Orders.`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'invalid') return { text: `\u274C Cashback not eligible\n\nOrder ••••${payload.orderSuffix}\n\nAliExpress marked this purchase as not eligible for cashback.`, replyMarkup: ordersKeyboard }
  if (payload.kind === 'withdrawal_replacement_requested') return { text: `We couldn’t complete one part of your withdrawal.\n\nAmount needing a new payout method: $${payload.amount}\n\nChoose a new enabled payment method. Your amount is fixed and your cashback remains reserved.`, replyMarkup: { inline_keyboard: [[{ text: 'Choose replacement method', callback_data: `replace:start:${payload.replacementRequestId}` }], [{ text: 'Cancel', callback_data: `replace:cancel:${payload.replacementRequestId}` }]] } }
  const title = payload.kind === 'withdrawal_paid' ? '\u2705 Withdrawal paid' : payload.kind === 'withdrawal_failed' ? '\u274C Withdrawal failed' : '\u274C Withdrawal rejected'
  const body = payload.kind === 'withdrawal_paid' ? 'Your withdrawal has been marked as paid.' : payload.kind === 'withdrawal_failed' ? 'Your withdrawal could not be completed.\n\nCheck My Withdrawals for the latest status.' : 'Check My Withdrawals for the latest status.'
  return { text: `${title}\n\nAmount: $${payload.amount}${payload.method ? `\nMethod: ${payload.method}` : ''}\n\n${body}`, replyMarkup: withdrawalKeyboard }
  */
}
