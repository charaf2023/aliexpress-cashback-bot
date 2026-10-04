import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { publicSiteConfig, telegramAuthHref } from './src/config'
import { renderHomepage } from './src/homepage'
import { localeDirection, normalizePublicLocale, translations } from './src/i18n'

describe('Cashly public homepage', () => {
  it('defaults unknown public visitors to Arabic and uses genuine RTL', () => {
    expect(normalizePublicLocale(null)).toBe('ar')
    expect(normalizePublicLocale('de')).toBe('ar')
    expect(localeDirection('ar')).toBe('rtl')
    expect(renderHomepage('ar')).toContain('lang="ar" dir="rtl"')
    expect(renderHomepage('ar')).toContain('aria-label="دراهمك ترجعلك"')
    expect(renderHomepage('ar')).toContain('class="money-bag-accent"')
  })

  it('renders complete natural English and French LTR variants', () => {
    expect(localeDirection('en')).toBe('ltr')
    expect(localeDirection('fr')).toBe('ltr')
    expect(renderHomepage('en')).toContain('aria-label="Shopping that gives back."')
    expect(renderHomepage('fr')).toContain('aria-label="Vos achats vous récompensent."')
    const keys = Object.keys(translations.ar).sort()
    expect(Object.keys(translations.en).sort()).toEqual(keys)
    expect(Object.keys(translations.fr).sort()).toEqual(keys)
  })

  it('provides accessible desktop and mobile navigation with a persistent language control', () => {
    const html = renderHomepage('ar')
    expect(html).toContain('class="skip-link"')
    expect(html).toContain('data-menu-button')
    expect(html).toContain('aria-controls="mobile-navigation"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-language')
    expect(html).toContain('aria-live="polite"')
    expect(readFileSync('site/src/main.ts', 'utf8')).toContain('cashly_public_locale')
  })

  it('keeps the approved cinematic hero composition responsive and mascot-ready', () => {
    const html = renderHomepage('ar')
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(html).toContain('class="hero-flow"')
    expect(html.match(/class="hero-flow-item"/g)).toHaveLength(3)
    expect(html.match(/data-demo-card/g)).toHaveLength(4)
    expect(html).toContain('data-production-asset="/assets/cheerful_winking_robot_coin_mascot.png"')
    expect(css).toContain('@media (max-width: 430px)')
    expect(css).toContain('overflow-x: hidden')
    expect(css).toContain(':focus-visible')
    expect(css).toContain('[dir="rtl"] .hero h1 strong')
    expect(css).toContain('padding-block: .015em .15em')
  })

  it('keeps Telegram web login safely disabled while preserving the Phase 3J.1C route', () => {
    expect(publicSiteConfig.telegramLoginEnabled).toBe(false)
    expect(telegramAuthHref('/?utm_source=future')).toBe('/auth/telegram/start?return_to=%2F%3Futm_source%3Dfuture')
    const html = renderHomepage('en', '/?utm_source=future')
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('/auth/telegram/start?return_to=')
    expect(html).not.toContain('oauth.telegram.org')
    expect(html).not.toContain('telegram-login')
  })

  it('links only to the intended public Telegram ecosystem', () => {
    const html = renderHomepage('en')
    for (const username of ['AliCashbackDZBot', 'CashlyOfficialDZ', 'CashlyActivity', 'CashlyDeals']) {
      expect(html).toContain(`https://t.me/${username}`)
    }
    expect(html).not.toMatch(/Support Team|TELEGRAM_SUPPORT_CHAT_ID|-100\d+/)
  })

  it('renders the required education, withdrawal, trust, and FAQ content conservatively', () => {
    const html = renderHomepage('en')
    expect(html).toContain('How Cashly works')
    expect(html).toContain('not every order is guaranteed to qualify')
    expect(html).toContain('full available balance')
    expect(html).toContain('No fake testimonials or invented numbers')
    expect(html.match(/<details class="faq-item/g)).toHaveLength(6)
    expect(html).not.toContain('$5')
  })

  it('uses the approved Cashly logo and mascot assets', () => {
    const html = renderHomepage('ar')
    expect(html).toContain('/assets/cheerful_winking_robot_coin_mascot.png')
    expect(html.match(/\/assets\/cashly_neon_cashback_logo\.png/g)).toHaveLength(3)
    expect(html).not.toMatch(/mascotPending|stock|random robot/i)
  })

  it('contains no fake activity feed, attribution SDK, or database dependency', () => {
    const source = [
      readFileSync('site/src/homepage.ts', 'utf8'),
      readFileSync('site/src/main.ts', 'utf8'),
      readFileSync('site/src/config.ts', 'utf8'),
    ].join('\n')
    expect(source).not.toMatch(/DATABASE_URL|createDatabase|drizzle|neon\(/)
    expect(source).not.toMatch(/fbq\(|Meta Pixel|facebook\.com\/tr|utm_(source|campaign).*localStorage/i)
    expect(source).not.toMatch(/customer name|wallet address|provider order/i)
    expect(renderHomepage('en')).not.toMatch(/activity-item|live-withdrawal|testimonial-card/i)
  })

  it('configures Static Assets without bypassing Worker API, auth, webhook, or health routes', () => {
    const wrangler = readFileSync('wrangler.jsonc', 'utf8')
    expect(wrangler).toContain('"directory": "./site/dist"')
    for (const route of ['/health', '/auth/*', '/api/*', '/telegram/*']) expect(wrangler).toContain(`"${route}"`)
  })

  it('defines the approved semantic brand tokens and reduced-motion behavior', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    for (const token of ['--cashly-bg', '--cashly-surface', '--cashly-blue', '--cashly-cyan', '--cashly-green', '--cashly-violet', '--cashly-gold', '--cashly-text', '--cashly-muted', '--cashly-danger', '--cashly-warning']) {
      expect(css).toContain(token)
    }
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
