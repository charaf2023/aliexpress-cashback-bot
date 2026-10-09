import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { publicSiteConfig, telegramAuthHref } from './src/config'
import { moneyGraphicViolatesHeadingGap, renderHomepage, updateMoneyGraphicCollision } from './src/homepage'
import { localeDirection, normalizePublicLocale, translations } from './src/i18n'

describe('Cashly public homepage', () => {
  it('defaults unknown public visitors to Arabic and uses genuine RTL', () => {
    expect(normalizePublicLocale(null)).toBe('ar')
    expect(normalizePublicLocale('de')).toBe('ar')
    expect(localeDirection('ar')).toBe('rtl')
    expect(renderHomepage('ar')).toContain('lang="ar" dir="rtl"')
    expect(renderHomepage('ar')).toContain('aria-label="استرجع جزءاً من أموالك"')
    expect(renderHomepage('ar')).toContain('class="money-bag-accent"')
  })

  it('hides only the decorative money graphic when it violates the heading safety gap and restores it later', () => {
    const heading = { top: 100, right: 500, bottom: 260, left: 100 }
    const collision = { top: 150, right: 570, bottom: 250, left: 490 }
    const clear = { top: 150, right: 700, bottom: 250, left: 520 }
    expect(moneyGraphicViolatesHeadingGap(heading, collision, 10)).toBe(true)
    expect(moneyGraphicViolatesHeadingGap(heading, clear, 10)).toBe(false)

    const toggle = vi.fn()
    const graphic = { getBoundingClientRect: () => collision, classList: { toggle } }
    expect(updateMoneyGraphicCollision({ getBoundingClientRect: () => heading }, graphic, 10)).toBe(true)
    expect(toggle).toHaveBeenLastCalledWith('is-collision-hidden', true)
    graphic.getBoundingClientRect = () => clear
    expect(updateMoneyGraphicCollision({ getBoundingClientRect: () => heading }, graphic, 10)).toBe(false)
    expect(toggle).toHaveBeenLastCalledWith('is-collision-hidden', false)

    const source = readFileSync('site/src/homepage.ts', 'utf8')
    expect(source).toContain('new ResizeObserver(schedule)')
    expect(source).toContain('document.fonts?.ready.then(schedule)')
    expect(source).toContain('observer?.disconnect()')
    expect(source).toContain("window.removeEventListener('resize', schedule)")
    expect(source).toContain("window.removeEventListener('orientationchange', schedule)")
    expect(source).not.toMatch(/setInterval|poll/i)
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
    expect(html).toContain('<section class="section" id="how">')
  })

  it('renders the approved Arabic, English, and French hero and five-step order flow', () => {
    expect(translations.ar).toMatchObject({
      eyebrow: 'تسوّق واربح كاش باك. تسوّق بذكاء!',
      heroTitle: 'استرجع جزءاً من أموالك',
      heroLead: 'انسخ رابط المنتج من AliExpress، وألصقه في Cashly، واشترِ عبر رابط الكاش باك، ثم أضف رقم الطلب بعد الشراء ليتمكن Cashly من متابعة الكاش باك الخاص بك.',
    })
    expect(translations.en).toMatchObject({
      heroTitle: 'Buy and earn cashback. Shop smarter!',
      heroLead: 'Copy the AliExpress product link, paste it into Cashly, buy through your cashback link, then submit your AliExpress Order ID so Cashly can track your cashback claim.',
    })
    expect(translations.fr).toMatchObject({
      heroTitle: 'Achetez et gagnez du cashback. Achetez plus malin !',
      heroLead: 'Copiez le lien du produit AliExpress, collez-le dans Cashly, achetez via votre lien cashback, puis ajoutez votre numéro de commande AliExpress pour que Cashly puisse suivre votre demande de cashback.',
    })
    for (const locale of ['ar', 'en', 'fr'] as const) {
      const html = renderHomepage(locale)
      expect(html.match(/class="glass-card step-card reveal"/g)).toHaveLength(5)
      expect(html).toContain('AliExpress')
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
    expect(readFileSync('site/src/main.ts', 'utf8')).toContain('cashly_public_locale')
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
    expect(css).toContain('.hero-flow { grid-template-columns: 1fr; gap: 8px; }')
    expect(html.match(/data-demo-card/g)).toHaveLength(4)
    expect(html).toContain('data-production-asset="/assets/cheerful_winking_robot_coin_mascot.png"')
    expect(css).toContain('@media (max-width: 430px)')
    expect(css).toContain('overflow-x: hidden')
    expect(css).toContain(':focus-visible')
    expect(css).toContain('.money-bag-accent.is-collision-hidden { visibility: hidden; opacity: 0; }')
    expect(css).not.toContain('.hero h1.is-collision-hidden')
    expect(css).toContain('.hero h1 { max-width: 690px; margin: 20px 0 18px; color: #fff; font-size: clamp(3.5rem, calc(1.7rem + 2.8vw), 5.85rem);')
    expect(css).toContain('@media (min-width: 1021px)')
    expect(css).toContain('[dir="rtl"] .hero h1 { font-size: clamp(3.25rem, calc(1.4rem + 2.75vw), 5.5rem); }')
    expect(css).toContain('.hero h1 { font-size: clamp(3.7rem, 7vw, 5.4rem); }')
    expect(css).toContain('.hero h1 { font-size: clamp(3.15rem, 14vw, 4.8rem); max-width: 620px; }')
    expect(css).toContain('[dir="rtl"] .hero h1 strong')
    expect(css).toContain('[dir="rtl"] .hero h1 { letter-spacing: -.045em; line-height: 1.1;')
    expect(css).toContain('padding-block: .015em .15em')
    expect(css).toContain('.money-bag-accent { position: absolute; z-index: 4; width: 80px;')
    expect(css).toContain('.money-bag-accent { width: 66px;')
    expect(css).toContain('.money-bag-accent { width: 60px;')
    expect(css).toContain('.money-bag-accent { width: 50px;')
    expect(css).toContain('.card-withdraw { inset-block-end: -2%; inset-inline-start: -3%;')
    expect(css).toContain('.card-withdraw { inset-block-end: -3%; inset-inline-start: -4%; }')
    expect(css).toContain('.card-withdraw { inset-block-end: -2%; inset-inline-start: -2%; }')
    expect(css).toContain('.card-added { inset-block-end: 5%; inset-inline-end: -9%;')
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
