import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  customerAppRoutes,
  formatCustomerUsd,
  normalizeCustomerAppRoute,
  renderCustomerAppPage,
  renderIdentityDecision,
  renderCustomerLogin,
} from './src/customer-app'
import { customerAppTranslationsComplete } from './src/customer-app-i18n'

const zeroBalance = {
  availableUsd: '0', processingUsd: '0', totalUsd: '0', paidUsd: '0',
  minimumWithdrawalUsd: '5.00', canRequestWithdrawal: false,
  remainingToMinimumUsd: '5.00', excludedNonUsdItemCount: 0,
}

describe('Cashly authenticated customer web app', () => {
  it('covers every authenticated route and preserves Arabic RTL by default', () => {
    expect(customerAppRoutes).toEqual(['/app', '/app/shop', '/app/orders', '/app/cashback', '/app/withdrawals', '/app/support', '/app/account'])
    expect(normalizeCustomerAppRoute('/app/unknown')).toBe('/app')
    const html = renderCustomerAppPage('/app', 'ar', {
      locale: 'ar', balance: zeroBalance, counts: { trackedOrderCount: 0, withdrawalCount: 0 },
    })
    expect(html).toContain('lang="ar" dir="rtl"')
    expect(html).toContain('مرحباً بك في Cashly')
    expect(html).toContain('aria-current="page"')
    expect(html).not.toContain('userId')
  })

  it('renders complete Arabic, English and French portal translations', () => {
    expect(customerAppTranslationsComplete()).toBe(true)
    expect(renderCustomerLogin('ar', true)).toContain('المتابعة عبر Google')
    expect(renderCustomerLogin('ar', true)).toContain('المتابعة عبر Telegram')
    expect(renderCustomerLogin('en', true)).toContain('Continue with Google')
    expect(renderCustomerLogin('en', true)).toContain('Continue with Telegram')
    expect(renderCustomerLogin('fr', true)).toContain('Continuer avec Google')
    expect(renderCustomerLogin('fr', true)).toContain('Continuer avec Telegram')
    expect(renderCustomerLogin('en')).toContain('aria-disabled="true"')
  })

  it('makes the existing-account versus new-account decision unmistakable in every locale', () => {
    const ar = renderIdentityDecision('ar')
    const en = renderIdentityDecision('en')
    const fr = renderIdentityDecision('fr')
    expect(ar).toContain('لدي حساب Cashly على Telegram')
    expect(ar).toContain('أنشئ حساب Cashly جديدًا')
    expect(en).toContain('I already have a Cashly Telegram account')
    expect(en).toContain('Create a new Cashly account')
    expect(fr).toContain("j'ai déjà un compte Cashly Telegram")
    expect(fr).toContain('Créer un nouveau compte Cashly')
    expect(`${ar}${en}${fr}`).not.toMatch(/\bmerge\b/i)
    expect(en).toContain('will NOT move or combine')
    expect(renderIdentityDecision('en', true)).toContain('different Cashly accounts')
    const reverse = renderIdentityDecision('en', false, 'telegram')
    expect(reverse).toContain('account on the website using Google')
    expect(reverse).toContain('Link it to this Telegram account')
    expect(reverse).toContain('Create a new Cashly account with Telegram')
  })

  it('shows connected sign-in methods without exposing provider subjects or internal IDs', () => {
    const html = renderCustomerAppPage('/app/account', 'en', {
      locale: 'en', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance,
      destination: { code: 'DZ', confirmed: true, providerSupported: true },
      signInMethods: { telegram: true, google: false },
    })
    expect(html).toContain('Sign-in methods')
    expect(html).toContain('ways to sign in to the SAME Cashly account')
    expect(html).toContain('Google')
    expect(html).toContain('Connect')
    expect(html).toContain('Telegram')
    expect(html).toContain('Connected')
    expect(html).not.toMatch(/provider_subject|telegram_user_id|user_id/i)
  })

  it('renders one canonical localized destination selector with Algeria first', () => {
    const html = renderCustomerAppPage('/app/account', 'en', {
      locale: 'en', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance,
      destination: { code: 'FR', confirmed: true, providerSupported: true },
    })
    expect(html).toContain('data-country-form')
    expect(html.indexOf('value="DZ"')).toBeLessThan(html.indexOf('value="FR"'))
    expect(html).toContain('value="FR" selected')
    expect(html).toContain('Shopping and delivery destination')
    expect(html).toContain('nationality, residence, or language')
  })

  it('uses exact decimal strings rather than floating point for money display', () => {
    expect(formatCustomerUsd('9007199254740993.215')).toBe('$9007199254740993.22')
    expect(formatCustomerUsd('18.4')).toBe('$18.40')
    expect(() => formatCustomerUsd('18.4 USD')).toThrow()
  })

  it('renders polished zero-data orders, cashback and withdrawals without fake activity', () => {
    const orders = renderCustomerAppPage('/app/orders', 'en', { items: [], page: 1, totalPages: 1, total: 0 }, true)
    const cashback = renderCustomerAppPage('/app/cashback', 'fr', { locale: 'fr', balance: zeroBalance }, true)
    const withdrawals = renderCustomerAppPage('/app/withdrawals', 'ar', { locale: 'ar', items: [] }, true)
    expect(orders).toContain('No tracked orders yet.')
    expect(cashback).toContain('Votre solde cashback')
    expect(withdrawals).toContain('لا توجد سحوبات بعد.')
    expect(`${orders}${cashback}${withdrawals}`).not.toMatch(/testimonial|live activity|provider order|wallet address/i)
  })

  it('renders website-native shopping, withdrawal, support, and language action surfaces', () => {
    const dashboard = renderCustomerAppPage('/app', 'en', {
      locale: 'en', balance: zeroBalance, counts: { trackedOrderCount: 0, withdrawalCount: 0 },
    })
    const shop = renderCustomerAppPage('/app/shop', 'en', {})
    const withdrawals = renderCustomerAppPage('/app/withdrawals', 'en', { locale: 'en', items: [], options: { availableUsd: '5.00', minimumUsd: '5.00', canRequest: true, remainingUsd: '0', methods: [{ id: 1, code: 'usdt', displayName: 'USDT', payoutCurrency: 'USDT', minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'usdt_wallet', customerInstructions: 'Network and wallet' }] } })
    const support = renderCustomerAppPage('/app/support', 'fr', { items: [] })
    expect(dashboard).toContain('href="/app/shop"')
    expect(shop).toContain('data-shop-form')
    expect(withdrawals).toContain('data-withdraw-form')
    expect(withdrawals).not.toContain('name="amount"')
    expect(support).toContain('data-support-create')
  })

  it('contains no public-data query, polling loop, or client customer authority', () => {
    const source = [
      readFileSync('site/src/customer-app.ts', 'utf8'),
      readFileSync('site/src/main.ts', 'utf8'),
    ].join('\n')
    expect(source).not.toMatch(/DATABASE_URL|createDatabase|drizzle|neon\(/)
    expect(source).not.toMatch(/setInterval|user_id|telegram_id|provider_subject/i)
    expect(source).toContain("postCustomerJson('/api/customer/country'")
    expect(source).toContain("fetch('/api/me'")
    expect(source).toContain("method: 'POST'")
    expect(source).toContain("'/auth/logout'")
  })

  it('locks withdrawal submission and reuses one request key across safe retries', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain("form.dataset.submitting === 'true'")
    expect(source).toContain('form.dataset.idempotencyKey ?? crypto.randomUUID()')
    expect(source).toContain('if (!successful && submit) submit.disabled = false')
    expect(source).toContain('methodLabel')
  })

  it('renders an owner-safe localized allocation replacement action without amount or internal IDs', () => {
    const html = renderCustomerAppPage('/app/withdrawals', 'en', {
      locale: 'en', items: [],
      replacements: {
        requests: [{ reference: '123e4567-e89b-42d3-a456-426614174000', amountUsd: '2.27', status: 'pending_customer', expiresAt: '2026-10-05T12:00:00Z' }],
        methods: [{ id: 2, code: 'usdt', displayName: 'USDT', payoutCurrency: 'USDT', destinationType: 'usdt_wallet' }],
      },
    })
    expect(html).toContain('Update a failed payout destination')
    expect(html).toContain('data-replacement-form')
    expect(html).toContain('$2.27')
    expect(html).not.toContain('allocationId')
    expect(html).not.toContain('withdrawalId')
    expect(html).not.toContain('name="amount"')
    expect(customerAppTranslationsComplete()).toBe(true)
  })

  it('ships accessible responsive portal styles and noindexes app route shells', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    const vite = readFileSync('site/vite.config.mts', 'utf8')
    expect(css).toContain('.customer-mobile-nav')
    expect(css).toContain('@media (max-width: 520px)')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(vite).toContain('noindex,nofollow')
    for (const route of customerAppRoutes) expect(vite).toContain(`'${route}'`)
  })
})
