import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  customerAppRoutes,
  formatCustomerUsd,
  normalizeCustomerAppRoute,
  renderCustomerAppPage,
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
    expect(customerAppRoutes).toEqual(['/app', '/app/orders', '/app/cashback', '/app/withdrawals', '/app/account'])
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
    expect(renderCustomerLogin('ar')).toContain('المتابعة عبر Telegram')
    expect(renderCustomerLogin('en')).toContain('Continue with Telegram')
    expect(renderCustomerLogin('fr')).toContain('Continuer avec Telegram')
    expect(renderCustomerLogin('en')).toContain('aria-disabled="true"')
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

  it('keeps withdrawals read-only and delegates tracked shopping to the existing Cashly bot', () => {
    const dashboard = renderCustomerAppPage('/app', 'en', {
      locale: 'en', balance: zeroBalance, counts: { trackedOrderCount: 0, withdrawalCount: 0 },
    })
    const withdrawals = renderCustomerAppPage('/app/withdrawals', 'en', { locale: 'en', items: [] })
    expect(dashboard).toContain('https://t.me/AliCashbackDZBot')
    expect(withdrawals).toContain('disabled')
    expect(withdrawals).not.toMatch(/api\/customer\/withdraw|method="post"/i)
  })

  it('contains no public-data query, polling loop, or client customer authority', () => {
    const source = [
      readFileSync('site/src/customer-app.ts', 'utf8'),
      readFileSync('site/src/main.ts', 'utf8'),
    ].join('\n')
    expect(source).not.toMatch(/DATABASE_URL|createDatabase|drizzle|neon\(/)
    expect(source).not.toMatch(/setInterval|user_id|telegram_id|provider_subject/i)
    expect(source).toContain("fetch('/api/me'")
    expect(source).toContain("method: 'POST'")
    expect(source).toContain("'/auth/logout'")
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
