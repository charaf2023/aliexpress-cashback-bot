import { formatUsdForDisplay, type UserUsdCashbackBalance } from '../cashback/balance'
import { CUSTOMER_LOCALES, t, type CustomerLocale } from '../i18n/customer'
import type {
  TelegramInlineKeyboardMarkup,
  TelegramReplyKeyboardMarkup,
} from './types'

export type CustomerMenuAction =
  | 'how'
  | 'claim'
  | 'orders'
  | 'balance'
  | 'withdraw'
  | 'shop'
  | 'offers'
  | 'account'
  | 'support'
  | 'language'
  | 'back'
  | 'cancel'

const MENU_KEYS: ReadonlyArray<readonly [CustomerMenuAction, Parameters<typeof t>[1]]> = [
  ['how', 'keyboard.how'],
  ['claim', 'keyboard.add_order'],
  ['orders', 'keyboard.orders'],
  ['balance', 'keyboard.cashback'],
  ['withdraw', 'keyboard.withdraw'],
  ['shop', 'keyboard.shop'],
  ['offers', 'keyboard.offers'],
  ['account', 'keyboard.account'],
  ['support', 'keyboard.support'],
  ['language', 'keyboard.language'],
  ['back', 'common.back'],
  ['cancel', 'common.cancel'],
]

export function createMainReplyKeyboard(locale: CustomerLocale): TelegramReplyKeyboardMarkup {
  return {
    keyboard: [
      [{ text: t(locale, 'keyboard.how') }],
      [{ text: t(locale, 'keyboard.shop') }, { text: t(locale, 'keyboard.add_order') }],
      [{ text: t(locale, 'keyboard.orders') }, { text: t(locale, 'keyboard.cashback') }],
      [{ text: t(locale, 'keyboard.withdraw') }, { text: t(locale, 'keyboard.offers') }],
      [{ text: t(locale, 'keyboard.account') }, { text: t(locale, 'keyboard.support') }],
      [{ text: t(locale, 'keyboard.language') }],
    ],
    is_persistent: true,
    resize_keyboard: true,
    input_field_placeholder: t(locale, 'menu.title').split('\n')[0],
  }
}

export function resolveCustomerMenuAction(text: string): CustomerMenuAction | null {
  const normalized = text.trim()
  for (const locale of CUSTOMER_LOCALES) {
    for (const [action, key] of MENU_KEYS) {
      if (normalized === t(locale, key)) return action
    }
  }
  return null
}

export function createLanguageKeyboard(): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: '🇩🇿 العربية', callback_data: 'locale:ar' }],
      [{ text: '🇬🇧 English', callback_data: 'locale:en' }],
      [{ text: '🇫🇷 Français', callback_data: 'locale:fr' }],
    ],
  }
}

export function createMembershipKeyboard(
  locale: CustomerLocale,
  officialChannelUsername: string,
): TelegramInlineKeyboardMarkup {
  const username = officialChannelUsername.replace(/^@/, '')
  return {
    inline_keyboard: [
      [{ text: t(locale, 'membership.open'), url: `https://t.me/${username}` }],
      [{ text: t(locale, 'membership.joined'), callback_data: 'membership:recheck' }],
    ],
  }
}

export interface CashlyChannelLinks {
  official: string
  activity: string
  deals: string
}

function telegramChannelUrl(username: string): string {
  return `https://t.me/${username.replace(/^@/, '')}`
}

export function createOffersKeyboard(
  locale: CustomerLocale,
  channels: CashlyChannelLinks,
): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: t(locale, 'offers.deals'), url: telegramChannelUrl(channels.deals) }],
      [{ text: t(locale, 'offers.official'), url: telegramChannelUrl(channels.official) }],
      [{ text: t(locale, 'offers.activity'), url: telegramChannelUrl(channels.activity) }],
    ],
  }
}

export function createSupportCategoryKeyboard(locale: CustomerLocale): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: t(locale, 'support.order'), callback_data: 'support:preview:order' }],
      [{ text: t(locale, 'support.cashback'), callback_data: 'support:preview:cashback' }],
      [{ text: t(locale, 'support.withdrawal'), callback_data: 'support:preview:withdrawal' }],
      [{ text: t(locale, 'support.other'), callback_data: 'support:preview:other' }],
    ],
  }
}

export function createOrdersPaginationKeyboard(
  locale: CustomerLocale,
  page: number,
  totalPages: number,
): TelegramInlineKeyboardMarkup | undefined {
  const buttons = []
  if (page > 1) buttons.push({ text: t(locale, 'orders.previous'), callback_data: `orders:page:${page - 1}` })
  if (page < totalPages) buttons.push({ text: t(locale, 'orders.next'), callback_data: `orders:page:${page + 1}` })
  return buttons.length > 0 ? { inline_keyboard: [buttons] } : undefined
}

function parseExactDecimal(value: string): { integer: bigint; scale: number } {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match) throw new Error('A monetary value is not an exact decimal.')
  const fraction = match[2] ?? ''
  return { integer: BigInt(`${match[1]}${fraction}`), scale: fraction.length }
}

function addExactDecimals(values: readonly string[]): string {
  const parsed = values.map(parseExactDecimal)
  const scale = parsed.reduce((maximum, value) => Math.max(maximum, value.scale), 0)
  const total = parsed.reduce(
    (sum, value) => sum + value.integer * 10n ** BigInt(scale - value.scale),
    0n,
  )
  if (scale === 0) return total.toString()
  const padded = total.toString().padStart(scale + 1, '0')
  return `${padded.slice(0, -scale)}.${padded.slice(-scale)}`
}

function usd(value: string): string {
  return `$${formatUsdForDisplay(value)}`
}

export function renderCashbackBalance(
  locale: CustomerLocale,
  balance: UserUsdCashbackBalance,
  estimatedCashbackUsd = '0',
): string {
  const unavailable = addExactDecimals([
    balance.pendingUsd,
    balance.waitingForFundingUsd,
    balance.reservedForWithdrawalUsd,
  ])
  const total = addExactDecimals([balance.availableUsd, unavailable])
  const sections = [
    t(locale, 'balance.title'),
    t(locale, 'balance.estimated', { amount: usd(estimatedCashbackUsd) }),
    t(locale, 'balance.available', { available: usd(balance.availableUsd) }),
    t(locale, 'balance.not_available', { unavailable: usd(unavailable) }),
    t(locale, 'balance.total', { total: usd(total) }),
    t(locale, 'balance.minimum', { minimum: usd(balance.minimumWithdrawalUsd) }),
  ]
  if (balance.paidUsd !== '0') {
    sections.push(t(locale, 'balance.paid', { amount: usd(balance.paidUsd) }))
  }
  sections.push(balance.canRequestWithdrawal
    ? t(locale, 'balance.eligible')
    : t(locale, 'balance.need_more', { amount: usd(balance.remainingToMinimumUsd) }))
  return sections.join('\n\n')
}

export function renderWithdrawalIntro(
  locale: CustomerLocale,
  balance: UserUsdCashbackBalance,
): string {
  return [
    t(locale, 'withdraw.title'),
    t(locale, 'withdraw.available', { amount: usd(balance.availableUsd) }),
    t(locale, 'withdraw.minimum', { amount: usd(balance.minimumWithdrawalUsd) }),
    t(locale, 'withdraw.full_balance'),
    t(locale, 'withdraw.choose_method'),
  ].join('\n\n')
}

export function renderBelowMinimum(
  locale: CustomerLocale,
  balance: UserUsdCashbackBalance,
): string {
  return t(locale, 'withdraw.below_minimum', {
    available: usd(balance.availableUsd),
    minimum: usd(balance.minimumWithdrawalUsd),
    remaining: usd(balance.remainingToMinimumUsd),
  })
}

export function localeDisplayName(locale: CustomerLocale): string {
  if (locale === 'ar') return 'العربية'
  if (locale === 'fr') return 'Français'
  return 'English'
}
