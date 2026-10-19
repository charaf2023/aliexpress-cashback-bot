import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { publicSiteConfig } from './src/config'
import { publicContent, publicRoutes, type PublicRoute } from './src/public-pages-content'
import { metadataForRoute, renderPublicPage } from './src/public-pages'
import { canonicalUrl, CASHLY_PRODUCTION_ORIGIN } from './src/production-origin'

const locales = ['ar', 'en', 'fr'] as const
const informationRoutes = publicRoutes.filter((route): route is Exclude<PublicRoute, '/'> => route !== '/')

describe('Cashly public information website', () => {
  it('renders every public route in Arabic, English, and French with correct direction', () => {
    for (const locale of locales) {
      for (const route of informationRoutes) {
        const html = renderPublicPage(locale, route, `${route}?source=review`)
        expect(html).toContain(`lang="${locale}"`)
        expect(html).toContain(`dir="${locale === 'ar' ? 'rtl' : 'ltr'}"`)
        expect(html).toContain(`data-public-route="${route}"`)
        expect(html).toContain('<main id="main">')
        expect(html).toContain('<footer class="site-footer">')
        expect(html).toContain('data-language')
        expect(html).toContain('data-mobile-nav')
        expect(html).toContain(`href="${route}" aria-current="page"`)
      }
    }
  })

  it('describes the real AliExpress customer journey without making Cashly the seller', () => {
    const html = renderPublicPage('ar', '/how-it-works', '/how-it-works')
    expect(html).toContain('تسوّق عبر Cashly')
    expect(html).toContain('افتح AliExpress من خلال رابط Cashly المتتبّع، ثم أكمل طلبك كالمعتاد.')
    expect(html).toContain('Cashly لا ينشئ عملية الشراء نيابةً عنك')
    expect(html).toContain('ليست كل عملية شراء مؤهلة تلقائياً')
    expect((html.match(/class="glass-card public-content-card/g) ?? [])).toHaveLength(6)
  })

  it('keeps cashback explanations conservative and historical earning rules explicit', () => {
    for (const locale of locales) {
      const copy = publicContent(locale).pages['/cashback']
      expect(copy.cards).toHaveLength(7)
      const combined = `${copy.lead} ${copy.cards.map((card) => `${card.title} ${card.body}`).join(' ')} ${copy.note}`
      expect(combined.toLowerCase()).toMatch(locale === 'ar' ? /المزوّد/ : locale === 'fr' ? /fournisseur/ : /provider/)
      expect(combined.toLowerCase()).toMatch(locale === 'ar' ? /تاريخ/ : locale === 'fr' ? /histor/ : /histor/)
    }
  })

  it('states current withdrawal rules without promising permanent payout methods', () => {
    const pages = locales.map((locale) => publicContent(locale).pages['/withdrawals'])
    expect(pages[0].cards.map((card) => card.body).join(' ')).toContain('كامل رصيد الكاش باك المتاح')
    expect(pages[1].cards.map((card) => `${card.title} ${card.body}`).join(' ')).toContain('$5.00')
    expect(pages[2].cards.map((card) => `${card.title} ${card.body}`).join(' ')).toContain('dynamiques')
    for (const page of pages) {
      expect(`${page.title} ${page.lead} ${page.cards.map((card) => card.body).join(' ')}`).not.toMatch(/settled_waiting_withdrawal|reserved_for_withdrawal|allocation_id/i)
    }
  })

  it('provides the full searchable sixteen-question FAQ in every locale', () => {
    for (const locale of locales) {
      const copy = publicContent(locale).pages['/faq']
      expect(copy.faq).toHaveLength(16)
      const html = renderPublicPage(locale, '/faq', '/faq')
      expect(html).toContain('data-faq-search')
      expect((html.match(/data-faq-item/g) ?? [])).toHaveLength(16)
      expect(html).toContain('data-faq-empty')
    }
  })

  it('keeps Web customer features while directing support to Telegram in every locale', () => {
    const ar = publicContent('ar').pages['/faq'].faq.map((item) => item.answer).join(' ')
    const en = publicContent('en').pages['/faq'].faq.map((item) => item.answer).join(' ')
    const fr = publicContent('fr').pages['/faq'].faq.map((item) => item.answer).join(' ')
    expect(ar).toContain('Cashly متاح عبر الموقع وTelegram')
    expect(en).toContain('Cashly is available on Web and Telegram')
    expect(fr).toContain('Cashly est disponible sur le Web et Telegram')
    expect(ar).toContain('يمكنك استخدام حساب Cashly عبر الموقع لمتابعة طلباتك')
    expect(en).toContain('Use your Cashly account on the website to follow orders')
    expect(fr).toContain('Utilisez votre compte Cashly sur le site pour suivre les commandes')
    for (const locale of locales) {
      const faq = publicContent(locale).pages['/faq']
      const support = publicContent(locale).pages['/support']
      expect(`${faq.lead} ${faq.faq?.at(-2)?.answer} ${support.lead} ${support.note}`).toMatch(/Telegram/)
      expect(`${faq.lead} ${faq.faq?.at(-2)?.answer} ${support.lead} ${support.note}`).not.toMatch(/support on Web|Support on the Web|assistance sur le Web|assistance est disponible sur le Web|الدعم عبر الموقع|يتوفر الدعم عبر الموقع|choose the issue|sélectionnez le problème|حدّد نوع المشكلة/i)
      expect(renderPublicPage(locale, '/support', '/support')).toContain(publicSiteConfig.links.bot)
    }
    expect(`${ar}${en}${fr}`).not.toMatch(/future web portal|future connexion Web|واجهة العميل المتاحة حالياً/i)
  })

  it('links Deals and Activity only to their official public channels without fake feeds', () => {
    const deals = renderPublicPage('en', '/deals', '/deals')
    const activity = renderPublicPage('en', '/activity', '/activity')
    expect(deals).toContain(publicSiteConfig.links.deals)
    expect(activity).toContain(publicSiteConfig.links.activity)
    expect(deals).not.toMatch(/data-deal|fake deal|testimonial|rating/i)
    expect(activity).not.toMatch(/data-activity-item|customer name|withdrawal feed|cashback feed/i)
    expect(activity).not.toMatch(/\$\d/)
  })

  it('keeps public support on the bot and never reveals the private staff workspace', () => {
    for (const locale of locales) {
      const html = renderPublicPage(locale, '/support', '/support')
      expect(html).toContain(publicSiteConfig.links.bot)
      expect(html).not.toMatch(/TELEGRAM_SUPPORT_CHAT_ID|-100\d+|Cashly\s+\|\s+Support Team/i)
      expect(html).not.toContain('provider_subject')
    }
  })

  it('marks unresolved legal details for operator and legal completion', () => {
    for (const locale of locales) {
      for (const route of ['/privacy', '/terms'] as const) {
        const page = publicContent(locale).pages[route]
        expect(page.legalPlaceholder).toBeTruthy()
        expect(renderPublicPage(locale, route, route)).toContain('legal-placeholder')
      }
    }
  })

  it('provides localized page metadata and noindexes unknown routes', () => {
    for (const locale of locales) {
      for (const route of informationRoutes) {
        const metadata = metadataForRoute(locale, route)
        expect(metadata.title).toContain('Cashly')
        expect(metadata.description.length).toBeGreaterThan(45)
        expect(metadata.robots).toContain('index,follow')
      }
    }
    expect(metadataForRoute('ar', null).robots).toBe('noindex,follow')
    expect(renderPublicPage('ar', null, '/missing')).toContain('data-public-route="not-found"')
  })

  it('uses the approved apex production origin for canonical, Open Graph, robots, and sitemap metadata', () => {
    expect(CASHLY_PRODUCTION_ORIGIN).toBe('https://cash-ly.com')
    expect(canonicalUrl('/')).toBe('https://cash-ly.com/')
    expect(canonicalUrl('/faq/')).toBe('https://cash-ly.com/faq')
    const template = readFileSync(new URL('index.html', import.meta.url), 'utf8')
    expect(template).toContain('<link rel="canonical" href="https://cash-ly.com/"')
    expect(template).toContain('<meta property="og:url" content="https://cash-ly.com/"')
    expect(template).not.toContain('www.cash-ly.com')
    const robots = readFileSync(new URL('public/robots.txt', import.meta.url), 'utf8')
    expect(robots).toContain('Sitemap: https://cash-ly.com/sitemap.xml')
    const sitemap = readFileSync(new URL('public/sitemap.xml', import.meta.url), 'utf8')
    for (const route of publicRoutes) expect(sitemap).toContain(`<loc>${canonicalUrl(route)}</loc>`)
    expect(sitemap).not.toContain('localhost')
    expect(sitemap).not.toContain('www.cash-ly.com')
  })

  it('uses accessible landmarks, visible labels, safe external links, and active navigation', () => {
    for (const locale of locales) {
      for (const route of informationRoutes) {
        const html = renderPublicPage(locale, route, route)
        expect(html).toContain('class="skip-link"')
        expect(html).toContain('<nav class="nav container"')
        expect(html).toContain('aria-current="page"')
        expect(html).toContain('aria-controls="mobile-navigation"')
        expect(html).toContain('aria-expanded="false"')
        expect(html).toContain('rel="noopener noreferrer"')
        expect((html.match(/<h1>/g) ?? [])).toHaveLength(1)
        expect(html).not.toMatch(/<img(?![^>]*\salt=)[^>]*>/)
        expect(html).not.toMatch(/href="(?:javascript:|)"/i)
      }
    }
    const css = readFileSync(new URL('src/styles.css', import.meta.url), 'utf8')
    expect(css).toContain(':focus-visible')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('keeps informational rendering static and free of database, attribution, or private identity dependencies', () => {
    const files = ['src/public-pages.ts', 'src/public-pages-content.ts', 'src/shared.ts', 'src/main.ts']
      .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n')
    expect(files).not.toMatch(/DATABASE_URL|createDatabase|drizzle|neon\(|provider_subject|TELEGRAM_SUPPORT_CHAT_ID/)
    expect(files).not.toMatch(/Meta Pixel|fbq\(|facebook\.com\/tr|Conversions API|utm_source|campaign_id/i)
    expect(files).not.toMatch(/fetch\s*\(/)
  })

  it('uses Cloudflare SPA fallback while preserving Worker-first auth, API, Telegram, and health routes', () => {
    const wrangler = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
    expect(wrangler).toContain('"not_found_handling": "single-page-application"')
    for (const route of ['/health', '/auth/*', '/api/*', '/telegram/*']) expect(wrangler).toContain(`"${route}"`)
  })

  it('ships optimized WebP derivatives while retaining approved transparent masters', () => {
    const logoWebp = statSync(new URL('public/assets/cashly-neon-logo.webp', import.meta.url))
    const mascotWebp = statSync(new URL('public/assets/cashly-mascot-medium.webp', import.meta.url))
    const logoPng = statSync(new URL('public/assets/cashly_neon_cashback_logo.png', import.meta.url))
    const mascotPng = statSync(new URL('public/assets/cheerful_winking_robot_coin_mascot.png', import.meta.url))
    expect(logoWebp.size).toBeLessThan(logoPng.size)
    expect(mascotWebp.size).toBeLessThan(mascotPng.size)
  })
})
