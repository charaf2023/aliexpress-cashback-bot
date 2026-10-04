import { publicSiteConfig } from './config'
import { localeDirection, publicText, type PublicLocale } from './i18n'
import { publicContent, type ContentCard, type PublicRoute } from './public-pages-content'
import { escapeHtml, external, icon, renderAuthToast, renderFooter, renderHeader } from './shared'

function cardMarkup(card: ContentCard, index: number, numbered = false): string {
  return `<article class="glass-card public-content-card reveal">
    <div class="public-card-top"><span class="icon-box">${icon(card.icon)}</span>${numbered ? `<span class="step-number">${String(index + 1).padStart(2, '0')}</span>` : ''}</div>
    <h2>${escapeHtml(card.title)}</h2><p>${escapeHtml(card.body)}</p>
  </article>`
}

function channelHref(channel: 'bot' | 'deals' | 'activity' | 'official'): string {
  return publicSiteConfig.links[channel]
}

function channelCta(locale: PublicLocale, channel: 'bot' | 'deals' | 'activity' | 'official', label: string): string {
  const glyph = channel === 'bot' ? 'telegram' : channel === 'activity' ? 'cashback' : channel === 'official' ? 'shield' : 'sparkle'
  return `<a class="button button-primary public-channel-cta" href="${channelHref(channel)}" ${external}>${icon(glyph)}<span>${escapeHtml(label)}</span>${icon('arrow')}</a>`
}

function faqMarkup(locale: PublicLocale, faq: NonNullable<ReturnType<typeof publicContent>['pages']['/faq']['faq']>): string {
  const nav = publicContent(locale).navigation
  return `<div class="public-faq-tools reveal">
    <label class="faq-search">${icon('search')}<span class="sr-only">${escapeHtml(nav.searchFaq)}</span><input type="search" data-faq-search placeholder="${escapeHtml(nav.searchFaq)}" autocomplete="off" /></label>
    <p class="faq-empty" data-faq-empty hidden>${escapeHtml(nav.noFaqResults)}</p>
  </div>
  <div class="faq-list public-faq-list">
    ${faq.map(({ question, answer }) => `<details class="faq-item reveal" data-faq-item data-search="${escapeHtml(`${question} ${answer}`.toLocaleLowerCase(locale))}"><summary>${escapeHtml(question)}<span aria-hidden="true">+</span></summary><p>${escapeHtml(answer)}</p></details>`).join('')}
  </div>`
}

function pageVisual(route: PublicRoute, locale: PublicLocale): string {
  if (route !== '/about' && route !== '/support') {
    return `<div class="page-hero-orb" aria-hidden="true"><span>${icon(route === '/withdrawals' ? 'wallet' : route === '/cashback' ? 'cashback' : route === '/activity' ? 'sparkle' : 'shield')}</span><i></i><i></i><i></i></div>`
  }
  return `<div class="page-mascot-stage" aria-hidden="true"><span class="page-mascot-glow"></span><picture><source srcset="/assets/cashly-mascot-medium.webp" type="image/webp" /><img src="/assets/cheerful_winking_robot_coin_mascot.png" width="1122" height="1402" alt="${escapeHtml(publicText(locale, 'mascotAlt'))}" loading="eager" decoding="async" /></picture></div>`
}

function publicPage(locale: PublicLocale, route: Exclude<PublicRoute, '/'>, currentPath: string): string {
  const copy = publicContent(locale).pages[route]
  const numbered = route === '/how-it-works'
  const legal = route === '/privacy' || route === '/terms'
  return `<div class="site-shell public-page-shell" lang="${locale}" dir="${localeDirection(locale)}" data-locale="${locale}" data-public-route="${route}">
    <a class="skip-link" href="#main">${escapeHtml(publicText(locale, 'skip'))}</a>
    ${renderHeader(locale, route, currentPath)}
    <main id="main">
      <section class="page-hero section">
        <div class="hero-aurora" aria-hidden="true"></div>
        <div class="container page-hero-grid">
          <div class="page-hero-copy reveal is-visible"><span class="eyebrow"><span class="status-dot"></span>${escapeHtml(copy.kicker)}</span><h1>${escapeHtml(copy.title)}</h1><p>${escapeHtml(copy.lead)}</p></div>
          ${pageVisual(route, locale)}
        </div>
      </section>
      <section class="section public-content-section${legal ? ' legal-content-section' : ''}">
        <div class="container">
          ${copy.faq ? faqMarkup(locale, copy.faq) : `<div class="public-card-grid${numbered ? ' public-steps-grid' : ''}${legal ? ' legal-card-grid' : ''}">${copy.cards.map((card, index) => cardMarkup(card, index, numbered)).join('')}</div>`}
          ${copy.note ? `<aside class="public-note reveal">${icon('shield')}<p>${escapeHtml(copy.note)}</p></aside>` : ''}
          ${copy.legalPlaceholder ? `<aside class="legal-placeholder reveal" role="note">${icon('history')}<div><strong>${escapeHtml(publicContent(locale).navigation.customerRules)}</strong><p>${escapeHtml(copy.legalPlaceholder)}</p></div></aside>` : ''}
          ${copy.channel && copy.channelLabel ? `<div class="public-page-cta reveal"><span class="cta-glow" aria-hidden="true"></span><img src="/assets/cashly-mark.svg" width="72" height="72" alt="" loading="lazy" /><div><h2>${escapeHtml(copy.channelLabel)}</h2><p>${escapeHtml(copy.lead)}</p></div>${channelCta(locale, copy.channel, copy.channelLabel)}</div>` : ''}
        </div>
      </section>
    </main>
    ${renderFooter(locale, route)}${renderAuthToast(locale)}
  </div>`
}

function notFoundPage(locale: PublicLocale, currentPath: string): string {
  const copy = publicContent(locale).notFound
  const nav = publicContent(locale).navigation
  return `<div class="site-shell public-page-shell" lang="${locale}" dir="${localeDirection(locale)}" data-locale="${locale}" data-public-route="not-found">
    <a class="skip-link" href="#main">${escapeHtml(publicText(locale, 'skip'))}</a>${renderHeader(locale, null, currentPath)}
    <main id="main"><section class="page-hero section not-found-page"><div class="container page-hero-grid"><div class="page-hero-copy reveal is-visible"><span class="eyebrow">404</span><h1>${escapeHtml(copy.title)}</h1><p>${escapeHtml(copy.lead)}</p><a class="button button-primary" href="/">${icon('arrow')}<span>${escapeHtml(nav.backHome)}</span></a></div>${pageVisual('/about', locale)}</div></section></main>
    ${renderFooter(locale, null)}${renderAuthToast(locale)}
  </div>`
}

export function renderPublicPage(locale: PublicLocale, route: PublicRoute | null, currentPath: string): string {
  return route && route !== '/' ? publicPage(locale, route, currentPath) : notFoundPage(locale, currentPath)
}

export function metadataForRoute(locale: PublicLocale, route: PublicRoute | null): { title: string; description: string; robots: string } {
  if (route === '/') return { title: publicText(locale, 'pageTitle'), description: publicText(locale, 'pageDescription'), robots: 'index,follow,max-image-preview:large' }
  if (!route) return { title: `404 | Cashly`, description: publicContent(locale).notFound.lead, robots: 'noindex,follow' }
  const copy = publicContent(locale).pages[route]
  return { title: copy.metaTitle, description: copy.metaDescription, robots: 'index,follow,max-image-preview:large' }
}
