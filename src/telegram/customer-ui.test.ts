import { describe, expect, it } from 'vitest'
import { t } from '../i18n/customer'
import {
  createLanguageKeyboard,
  createMainReplyKeyboard,
  createMembershipKeyboard,
  createOffersKeyboard,
  createOrdersPaginationKeyboard,
  renderCashbackBalance,
  resolveCustomerMenuAction,
} from './customer-ui'

const balance = {
  pendingUsd: '0.100000000000000001',
  waitingForFundingUsd: '0.200000000000000002',
  availableUsd: '0.300000000000000003',
  reservedForWithdrawalUsd: '0',
  paidUsd: '0',
  minimumWithdrawalUsd: '5',
  canRequestWithdrawal: false,
  remainingToMinimumUsd: '4.699999999999999997',
  excludedNonUsdItemCount: 0,
}

describe('Cashly Telegram customer UI', () => {
  it.each(['ar', 'en', 'fr'] as const)('builds the persistent mobile keyboard for %s', (locale) => {
    const keyboard = createMainReplyKeyboard(locale)
    expect(keyboard.is_persistent).toBe(true)
    expect(keyboard.resize_keyboard).toBe(true)
    expect(keyboard.keyboard).toEqual([
      [{ text: t(locale, 'keyboard.how') }],
      [{ text: t(locale, 'keyboard.shop') }, { text: t(locale, 'keyboard.add_order') }],
      [{ text: t(locale, 'keyboard.orders') }, { text: t(locale, 'keyboard.cashback') }],
      [{ text: t(locale, 'keyboard.withdraw') }, { text: t(locale, 'keyboard.offers') }],
      [{ text: t(locale, 'keyboard.account') }, { text: t(locale, 'keyboard.support') }],
      [{ text: t(locale, 'keyboard.language') }],
    ])
  })

  it('routes localized labels to stable internal actions', () => {
    expect(resolveCustomerMenuAction('📦 طلباتي')).toBe('orders')
    expect(resolveCustomerMenuAction('💰 My Cashback')).toBe('balance')
    expect(resolveCustomerMenuAction('Créer votre lien cashback')).toBe('shop')
    expect(resolveCustomerMenuAction('➕ Add Order ID')).toBe('claim')
    expect(resolveCustomerMenuAction('❓ Comment ça marche ?')).toBe('how')
    expect(resolveCustomerMenuAction('arbitrary')).toBeNull()
  })

  it.each([
    ['ar', 'ابدأ بإنشاء رابط الكاش باك'],
    ['en', 'Start your cashback link'],
    ['fr', 'Créer votre lien cashback'],
  ] as const)('keeps How It Works first and the %s start-link and Add Order actions separate', (locale, startLabel) => {
    const keyboard = createMainReplyKeyboard(locale)
    expect(keyboard.keyboard[0]).toEqual([{ text: t(locale, 'keyboard.how') }])
    expect(keyboard.keyboard[1]).toEqual([
      { text: startLabel },
      { text: t(locale, 'keyboard.add_order') },
    ])
    expect(resolveCustomerMenuAction(startLabel)).toBe('shop')
    expect(resolveCustomerMenuAction(t(locale, 'keyboard.add_order'))).toBe('claim')
  })

  it('uses compact callbacks and only the Official channel for membership', () => {
    expect(createLanguageKeyboard().inline_keyboard.flat().map(button => button.callback_data))
      .toEqual(['locale:ar', 'locale:en', 'locale:fr'])
    const membership = createMembershipKeyboard('ar', '@CashlyOfficialDZ')
    expect(JSON.stringify(membership)).toContain('CashlyOfficialDZ')
    expect(JSON.stringify(membership)).not.toContain('CashlyActivity')
    expect(JSON.stringify(membership)).not.toContain('CashlyDeals')
  })

  it('links the three channel-hub destinations without inventing deal content', () => {
    const keyboard = createOffersKeyboard('en', {
      official: '@CashlyOfficialDZ',
      activity: '@CashlyActivity',
      deals: '@CashlyDeals',
    })
    expect(keyboard.inline_keyboard.flat().map(button => button.url)).toEqual([
      'https://t.me/CashlyDeals',
      'https://t.me/CashlyOfficialDZ',
      'https://t.me/CashlyActivity',
    ])
  })

  it('builds compact localized previous/next order pagination', () => {
    expect(createOrdersPaginationKeyboard('ar', 1, 3)?.inline_keyboard[0]).toEqual([
      { text: 'التالي ➡️', callback_data: 'orders:page:2' },
    ])
    expect(createOrdersPaginationKeyboard('fr', 2, 3)?.inline_keyboard[0]).toEqual([
      { text: '⬅️ Précédent', callback_data: 'orders:page:1' },
      { text: 'Suivant ➡️', callback_data: 'orders:page:3' },
    ])
    expect(createOrdersPaginationKeyboard('en', 1, 1)).toBeUndefined()
  })

  it('aggregates display totals with exact decimal arithmetic', () => {
    const rendered = renderCashbackBalance('en', balance)
    expect(rendered).toContain('$0.30')
    expect(rendered).toContain('$0.60')
    expect(rendered).toContain('$4.70')
  })
  it('puts canonical estimated cashback before other monetary values in all customer locales', () => {
    for (const [locale, label] of [['en', '✨ Estimated cashback'], ['ar', '✨ الأرباح التقديرية'], ['fr', '✨ Cashback estimé']] as const) {
      const rendered = renderCashbackBalance(locale, balance, '0.075')
      expect(rendered).toContain(`${label}\n$0.08`)
      expect(rendered.indexOf('$0.08')).toBeLessThan(rendered.indexOf('$0.30'))
      expect(rendered).not.toMatch(/provider|reconciliation|affiliate/i)
    }
  })
})
