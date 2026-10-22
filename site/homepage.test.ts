import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadEnv } from 'vite'
import { publicSiteConfig, telegramAuthHref } from './src/config'
import { renderHomepage } from './src/homepage'
import { localeDirection, normalizePublicLocale, translations } from './src/i18n'

describe('Cashly public homepage', () => {
  it('enables both customer login methods in the production Website build', () => {
    const production = loadEnv('production', resolve('site'), 'VITE_')
    expect(production.VITE_GOOGLE_LOGIN_ENABLED).toBe('true')
    expect(production.VITE_TELEGRAM_LOGIN_ENABLED).toBe('true')
  })
  it('defaults unknown public visitors to Arabic and uses genuine RTL', () => {
    expect(normalizePublicLocale(null)).toBe('ar')
    expect(normalizePublicLocale('de')).toBe('ar')
    expect(localeDirection('ar')).toBe('rtl')
    expect(renderHomepage('ar')).toContain('lang="ar" dir="rtl"')
    expect(renderHomepage('ar')).toContain('aria-label="اربح كاش باك مع كل عملية شراء من AliExpress"')
  })

  it('renders complete natural English and French LTR variants', () => {
    expect(localeDirection('en')).toBe('ltr')
    expect(localeDirection('fr')).toBe('ltr')
    expect(renderHomepage('en')).toContain('aria-label="Buy and earn cashback. Shop smarter!"')
    expect(renderHomepage('fr')).toContain('aria-label="Achetez et gagnez du cashback. Achetez plus malin !"')
    const keys = Object.keys(translations.ar).sort()
    expect(Object.keys(translations.en).sort()).toEqual(keys)
    expect(Object.keys(translations.fr).sort()).toEqual(keys)
  })

  it.each([
    ['ar', 'كيف أربح؟'],
    ['en', 'Learn how'],
    ['fr', 'Découvrez comment'],
  ] as const)('routes the %s primary CTA to the app and the secondary CTA to How It Works', (locale, learnLabel) => {
    const html = renderHomepage(locale)
    expect(html.match(/class="button button-primary" href="\/app\/"/g)).toHaveLength(2)
    expect(html).toContain('class="button button-secondary" href="#how"')
    expect(html).toContain(`<span>${learnLabel}</span>`)
    expect(html).toContain('<section class="how-cashly-artwork" id="how"')
    expect(html).toContain(`how-to-${locale}-mobile.webp`)
    expect(html).toContain(`how-to-${locale}-tablet.webp`)
    expect(html).toContain(`how-to-${locale}-desktop.webp`)
  })

  it('renders the approved Arabic, English, and French hero with localized responsive artwork', () => {
    expect(translations.ar).toMatchObject({
      eyebrow: 'كل عملية شراء = كاش باك',
      heroTitle: 'اربح كاش باك مع كل عملية شراء من AliExpress',
      heroTitleLead: 'اربح كاش باك',
      heroTitleAccent: 'مع كل عملية شراء',
      heroLead: 'تسوّق عبر Cashly، ثم أضف رقم مرجع طلبك لتتابع الكاش باك حتى يصبح متاحاً للسحب.',
      start: 'ابدأ تربح كاش باك',
    })
    expect(translations.en).toMatchObject({
      heroTitle: 'Buy and earn cashback. Shop smarter!',
      heroLead: 'Copy the AliExpress product link, paste it into Cashly, buy through your cashback link, then add the Ref. Number found under My Orders to follow your cashback.',
    })
    expect(translations.fr).toMatchObject({
      heroTitle: 'Achetez et gagnez du cashback. Achetez plus malin !',
      heroLead: 'Copiez le lien du produit AliExpress, collez-le dans Cashly, achetez via votre lien cashback, puis ajoutez le numéro de référence trouvé dans Mes commandes.',
    })
    for (const locale of ['ar', 'en', 'fr'] as const) {
      const html = renderHomepage(locale)
      expect(html).toContain(`how-to-${locale}-mobile.webp`)
      expect(html).toContain(`how-to-${locale}-tablet.webp`)
      expect(html).toContain(`how-to-${locale}-desktop.webp`)
      expect(html).toContain('media="(max-width: 600px)"')
      expect(html).toContain('media="(max-width: 1000px)"')
      expect(html).toContain('loading="lazy" decoding="async"')
      expect(html).not.toContain('how-cashly-card')
      expect(html).not.toContain('how-cashly-connector')
      expect(html).not.toContain('tracking-warning')
      expect(html).not.toContain('⚠️')
    }
  })

  it('provides accessible desktop and mobile navigation with a persistent language control', () => {
    const html = renderHomepage('ar')
    expect(html).toContain('class="skip-link"')
    expect(html).toContain('data-menu-button')
    expect(html).toContain('aria-controls="mobile-navigation"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-language')
    expect(html).toContain('aria-live="polite"')
    expect(readFileSync('site/src/main.ts', 'utf8')).toContain('storedPublicLocale()')
    expect(readFileSync('site/src/i18n.ts', 'utf8')).toContain('cashly_public_locale')
  })

  it('keeps the approved cinematic hero composition responsive and mascot-ready', () => {
    const html = renderHomepage('ar')
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(html).toContain('class="hero-flow"')
    expect(html.match(/class="hero-flow-item"/g)).toHaveLength(3)
    expect(html).toContain('تسوّق عبر Cashly')
    expect(html).toContain('اجمع الكاش باك')
    expect(html).toContain('اسحب رصيدك المتاح')
    expect(css).toContain('grid-template-columns: minmax(0,1fr) auto minmax(0,1fr) auto minmax(0,1fr)')
    expect(css).toContain('.hero-flow { width: 100%; display: grid;')
    expect(css).toContain('.hero-flow-arrow { align-self: center; display: grid; place-items: center;')
    expect(css).toContain('.hero-flow { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px;')
    expect(html.match(/data-demo-card/g)).toHaveLength(4)
    expect(html).toContain('data-production-asset="/assets/cheerful_winking_robot_coin_mascot.png"')
    expect(css).toContain('@media (max-width: 430px)')
    expect(css).toContain('overflow-x: hidden')
    expect(css).toContain(':focus-visible')
    expect(css).not.toContain('is-collision-hidden')
    expect(css).toContain('.hero h1 { max-width: 690px; margin: 20px 0 18px; color: #fff; font-size: clamp(3.5rem, calc(1.7rem + 2.8vw), 5.85rem);')
    expect(css).toContain('@media (min-width: 1021px)')
    expect(css).toContain('[dir="rtl"] .hero h1 { font-size: clamp(3rem, calc(1.1rem + 2.5vw), 5.1rem); }')
    expect(css).toContain('.hero-grid { grid-template-columns: minmax(0, 1fr) minmax(270px, 36%); gap: 14px; }')
    expect(css).toContain('.hero h1.hero-title-ar { font-size: clamp(2.6rem, 4.7vw, 3.25rem); }')
    expect(css).toContain('.hero h1 { font-size: clamp(3.15rem, 14vw, 4.8rem); max-width: 620px; }')
    expect(css).toContain('[dir="rtl"] .hero h1 strong')
    expect(css).toContain('[dir="rtl"] .hero h1 { letter-spacing: -.045em; line-height: 1.4;')
    expect(css).toContain('[dir="rtl"] .hero h1.hero-title-ar strong { display: block;')
    expect(html).toMatch(/<h1 class="hero-title-ar" dir="rtl"[^>]*><strong aria-hidden="true">اربح كاش باك<\/strong><span aria-hidden="true">مع كل عملية شراء <span class="hero-title-brand-group">من <bdi class="hero-title-brand" dir="ltr">AliExpress<\/bdi><\/span><\/span><\/h1>/)
    expect(css).toContain('.card-withdraw { inset-block-end: -2%; inset-inline-start: -3%;')
    expect(css).toContain('.card-withdraw { inset-block-end: -3%; inset-inline-start: -4%; }')
    expect(css).toContain('.card-withdraw { inset-block-end: -2%; inset-inline-start: -2%; }')
    expect(css).toContain('.card-added { inset-block-end: 5%; inset-inline-end: -9%;')
  })

  it('centers the Arabic offer and stacks equally sized CTAs on phones', () => {
    const html = renderHomepage('ar')
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(html.indexOf('كل عملية شراء = كاش باك')).toBeLessThan(html.indexOf('class="hero-title-ar"'))
    expect(html.indexOf('class="hero-title-ar"')).toBeLessThan(html.indexOf('class="hero-lead"'))
    expect(html.indexOf('class="hero-lead"')).toBeLessThan(html.indexOf('ابدأ تربح كاش باك'))
    expect(html.indexOf('ابدأ تربح كاش باك')).toBeLessThan(html.indexOf('class="hero-visual'))
    expect(html).toContain('<span>كيف أربح؟</span>')
    expect(css).toMatch(/\.hero-actions \.button-primary \{[^}]*color: #fff;/)
    expect(css).toContain('.hero-aurora { width: min(760px, 170vw);')
    expect(css).toContain('.hero h1.hero-title-ar { width: fit-content; max-width: 100%; direction: rtl; text-align: right; }')
    expect(css).toContain('.hero-copy { text-align: center; }')
    expect(css).toContain('.hero h1.hero-title-ar { margin-inline: auto; text-align: center; }')
    expect(css).toContain('.hero-actions { flex-direction: column; align-items: center; gap: 12px; margin-top: 18px; }')
    expect(css).toContain('.hero-actions .button { flex: none; width: min(100%, 360px); min-width: 0; }')
    expect(css).toContain('.hero-actions .button-primary { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); }')
    expect(css).toContain('.hero-visual { min-height: 350px; margin-inline: -28px; }')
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
    expect(html).toContain('full available balance')
    expect(html).toContain('$5.00 minimum')
    expect(html).toContain('USDT')
    expect(html).toContain('Mobile top-up')
    expect(html).toContain('No fake testimonials or invented numbers')
    expect(html.match(/<details class="faq-item/g)).toHaveLength(6)
    expect(html).not.toContain('One cashback item is never split between payouts')
  })

  it('uses one localized static artwork without duplicate reconstructed journey content', () => {
    for (const [locale, direction] of [['ar', 'rtl'], ['en', 'ltr'], ['fr', 'ltr']] as const) {
      const html = renderHomepage(locale)
      expect(html).toContain(`class="how-cashly-artwork" id="how" lang="${locale}" dir="${direction}"`)
      expect(html).toContain(`how-to-${locale}-mobile.webp`)
      expect(html).toContain(`how-to-${locale}-tablet.webp`)
      expect(html).toContain(`how-to-${locale}-desktop.webp`)
      expect(html).not.toContain('how-cashly-card')
      expect(html).not.toContain('how-cashly-connector')
    }
  })

  it('frames the infographic in a static responsive Cashly neon panel', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('max-width:1440px;margin:clamp(28px,4vw,56px) auto;padding:0;overflow:hidden;border:1px solid transparent;border-radius:24px')
    expect(css).toContain('linear-gradient(rgba(5,14,28,.94),rgba(5,14,28,.94)) padding-box,linear-gradient(135deg')
    expect(css).toContain('.how-cashly-artwork picture{display:block;width:100%;overflow:hidden;border-radius:inherit')
    expect(css).toMatch(/\.how-cashly-artwork img\{[^}]*height:auto/)
    expect(css).not.toMatch(/how-cashly.*(?:animation|@keyframes)/)
  })

  it('positions Web and Telegram as two interfaces for one Cashly platform', () => {
    const html = renderHomepage('en')
    expect(html).toContain('Cashly is available on Web and Telegram — two ways to access the same Cashly platform.')
    expect(html).toContain('Open my Web account')
    expect(html).toContain('Open Cashly on Telegram')
    expect(html).not.toContain('future web portal')
    expect(html).not.toContain('customer home today')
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
