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
    expect(renderHomepage('ar')).toContain('aria-label="استرجع جزءاً من أموالك"')
    expect(renderHomepage('ar')).toContain('class="money-bag-accent"')
  })

  it('keeps the decorative money graphic unconditional without collision observers or hiding classes', () => {
    const source = [
      readFileSync('site/src/homepage.ts', 'utf8'),
      readFileSync('site/src/main.ts', 'utf8'),
      readFileSync('site/src/styles.css', 'utf8'),
    ].join('\n')
    expect(renderHomepage('ar')).toContain('class="money-bag-accent"')
    expect(source).not.toMatch(/MoneyGraphicCollision|moneyGraphicViolatesHeadingGap|is-collision-hidden|ResizeObserver/)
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
    expect(html).toContain('<section class="how-cashly" id="how"')
  })

  it('renders the approved Arabic, English, and French hero and shared five-step journey', () => {
    expect(translations.ar).toMatchObject({
      eyebrow: 'تسوّق واربح كاش باك. تسوّق بذكاء!',
      heroTitle: 'استرجع جزءاً من أموالك',
      heroLead: 'انسخ رابط المنتج من AliExpress، وألصقه في Cashly، واشترِ عبر رابط الكاش باك، ثم أضف رقم المرجع الموجود داخل طلباتي لمتابعة الكاش باك.',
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
      expect(html.match(/class="how-cashly-card how-cashly-card--/g)).toHaveLength(5)
      expect(html).toContain('how-cashly-connector-line')
      expect(html).toContain(translations[locale].journeyCtaButton)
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
    expect(css).not.toContain('is-collision-hidden')
    expect(css).toContain('.hero h1 { max-width: 690px; margin: 20px 0 18px; color: #fff; font-size: clamp(3.5rem, calc(1.7rem + 2.8vw), 5.85rem);')
    expect(css).toContain('@media (min-width: 1021px)')
    expect(css).toContain('[dir="rtl"] .hero h1 { font-size: clamp(3rem, calc(1.1rem + 2.5vw), 5.1rem); }')
    expect(css).toContain('.hero h1 { font-size: clamp(3.7rem, 7vw, 5.4rem); }')
    expect(css).toContain('.hero h1 { font-size: clamp(3.15rem, 14vw, 4.8rem); max-width: 620px; }')
    expect(css).toContain('[dir="rtl"] .hero h1 strong')
    expect(css).toContain('[dir="rtl"] .hero h1 { letter-spacing: -.045em; line-height: 1.4;')
    expect(css).toContain('[dir="rtl"] .hero h1 strong { display: flex; align-items: center; gap: clamp(12px, 1.5vw, 24px); line-height: inherit;')
    expect(css).toContain('padding-block: .015em .15em')
    expect(css).toContain('.money-bag-accent { position: relative; z-index: 4; display: block; flex: 0 0 auto; width: clamp(64px, 7vw, 130px);')
    expect(css).not.toContain('.money-bag-accent { position: absolute;')
    expect(renderHomepage('ar')).toMatch(/hero-title-accent-text[^<]*<\/span><span class="money-bag-accent"/)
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
    expect(html).toContain('If eligible, your cashback continues through its stages')
    expect(html).toContain('full available balance')
    expect(html).toContain('$5.00 minimum')
    expect(html).toContain('USDT')
    expect(html).toContain('Mobile top-up')
    expect(html).toContain('No fake testimonials or invented numbers')
    expect(html.match(/<details class="faq-item/g)).toHaveLength(6)
    expect(html).not.toContain('One cashback item is never split between payouts')
  })

  it('uses localized Ref. Number terminology and customer-safe lifecycle wording', () => {
    const en = renderHomepage('en')
    const ar = renderHomepage('ar')
    const fr = renderHomepage('fr')
    expect(en).toContain('Add your order to Cashly')
    expect(en).toContain('Open AliExpress → My Orders. Find your order and copy its Ref. Number. Then return to your Cashly account and paste it into Add Order.')
    expect(en).not.toMatch(/رقم المرجع|طلباتي|affiliate reporting|provider reconciliation/i)
    expect(ar).toContain('أضف طلبك إلى Cashly')
    expect(ar).toContain('افتح AliExpress ← طلباتي. ابحث عن طلبك وانسخ رقم المرجع، ثم ارجع إلى حسابك في Cashly والصقه في إضافة طلب.')
    expect(ar).not.toMatch(/Ref\. Number|My Orders|تقارير AliExpress/)
    expect(fr).toContain('Ajoutez votre commande à Cashly')
    expect(fr).toContain('Ouvrez AliExpress → Mes commandes. Trouvez votre commande et copiez son numéro de référence, puis revenez sur votre compte Cashly et collez-le dans Ajouter une commande.')
    expect(en).toContain('Waiting for platform update')
    expect(en).toContain('Cashback confirmed')
    expect(en).toContain('not yet available to withdraw')
    expect(en).toContain('Cashback available')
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
