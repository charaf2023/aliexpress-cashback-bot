import { describe, expect, it } from 'vitest'
import {
  CUSTOMER_LOCALES,
  CUSTOMER_TRANSLATIONS,
  DEFAULT_CUSTOMER_LOCALE,
  normalizeCustomerLocale,
  t,
  type CustomerTranslationKey,
} from './customer'

describe('Cashly customer localization', () => {
  it('defaults new and invalid preferences to Arabic', () => {
    expect(DEFAULT_CUSTOMER_LOCALE).toBe('ar')
    expect(normalizeCustomerLocale(undefined)).toBe('ar')
    expect(normalizeCustomerLocale('de')).toBe('ar')
    expect(normalizeCustomerLocale('en')).toBe('en')
  })

  it('keeps exactly Arabic, English, and French with complete key coverage', () => {
    expect(CUSTOMER_LOCALES).toEqual(['ar', 'en', 'fr'])
    const expected = Object.keys(CUSTOMER_TRANSLATIONS.en).sort()
    for (const locale of CUSTOMER_LOCALES) {
      expect(Object.keys(CUSTOMER_TRANSLATIONS[locale]).sort()).toEqual(expected)
      expect(Object.values(CUSTOMER_TRANSLATIONS[locale]).every(Boolean)).toBe(true)
    }
  })

  it('interpolates safely and fails loudly for missing parameters or keys', () => {
    expect(t('fr', 'account.orders', { count: 3 })).toContain('3')
    expect(() => t('ar', 'account.orders')).toThrow(/parameter/)
    expect(() => t('en', 'missing' as CustomerTranslationKey)).toThrow(/translation/)
  })

  it('contains natural script-specific start copy without fake RTL spacing', () => {
    expect(t('ar', 'start.welcome')).toContain('مرحباً بك في Cashly')
    expect(t('en', 'start.welcome')).toContain('Welcome to Cashly')
    expect(t('fr', 'start.welcome')).toContain('Bienvenue sur Cashly')
    expect(t('ar', 'start.welcome').split('\n').filter(Boolean).every(line => line === line.trimStart())).toBe(true)
  })

  it('uses formal Arabic for the customer menu, shopping, and order-claim flow', () => {
    expect(t('ar', 'keyboard.how')).toBe('❓ كيف أربح كاش باك؟')
    expect(t('ar', 'keyboard.add_order')).toBe('➕ إضافة رقم الطلب')
    expect(t('ar', 'shop.found')).toContain('قبل الشراء')
    expect(t('ar', 'claim.prompt')).toContain('رقم الطلب وحده لا يضمن الكاش باك')
    expect(t('ar', 'claim.awaiting')).toContain('يجب أن يكون الطلب مؤهلاً وأن يتم الشراء عبر رابط تسوق Cashly')
    expect(t('ar', 'claim.awaiting')).not.toMatch(/تقارير|ينسب AliExpress/)
    const transactionalCopy = ['shop.found', 'claim.prompt', 'claim.awaiting']
      .map(key => t('ar', key as CustomerTranslationKey)).join('\n')
    expect(transactionalCopy).not.toMatch(/اشري|كيفاش|دراهم|ترجعلك|\bباش\b|تاعك|\bراح\b|ما تضمنش|ما ينسبش|ما يتسجلش|شريت|لقى|حاب|تاعو|\bكمل\b/)
  })
})
