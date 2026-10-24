import { publicSiteConfig } from './config'
import { publicText, type PublicLocale } from './i18n'
import { publicContent, type PageIcon, type PublicRoute } from './public-pages-content'

export const external = 'target="_blank" rel="noopener noreferrer"'

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]!)
}

export function icon(name: PageIcon | 'arrow' | 'menu' | 'play' | 'search' | 'account' | 'tag' | 'receipt' | 'copy' | 'external'): string {
  const paths = {
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    bag: '<path d="M6 8h12l-1 11H7L6 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/>',
    cashback: '<path d="M6.5 8A6 6 0 1 1 6 15"/><path d="M6.5 4v4h4"/><path d="M12 8v8m2-6.5c-.6-1-4-1-4 .7s4 1.1 4 2.8-3.4 1.7-4 .5"/>',
    wallet: '<path d="M4 7.5h15v11H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2h12v4"/><path d="M14 11h7v4h-7a2 2 0 0 1 0-4Z"/>',
    history: '<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6"/><path d="M4 4v4.6h4.6M12 8v5l3 2"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    telegram: '<path d="m21 3-4 18-6-5-4 3 1-6 9-7-11 5-5-2 20-6Z"/>',
    shield: '<path d="M12 3 4.5 6v5.5c0 4.5 3 7.8 7.5 9.5 4.5-1.7 7.5-5 7.5-9.5V6L12 3Z"/><path d="m9 12 2 2 4-4"/>',
    sparkle: '<path d="m12 2 1.5 5.5L19 9l-5.5 1.5L12 16l-1.5-5.5L5 9l5.5-1.5L12 2ZM19 16l.6 2.4L22 19l-2.4.6L19 22l-.6-2.4L16 19l2.4-.6L19 16Z"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4V8Z"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
    tag: '<path d="M3 12V4h8l10 10-7 7L3 12Z"/><circle cx="7.5" cy="8" r="1"/>',
    receipt: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Z"/><path d="M8 8h8M8 12h8"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    external: '<path d="M13 4h7v7M20 4l-9 9"/><path d="M20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h6"/>',
  }
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
}

function activeAttribute(route: PublicRoute | null, target: PublicRoute): string {
  return route === target ? ' aria-current="page"' : ''
}

export function renderHeader(locale: PublicLocale, route: PublicRoute | null, currentPath: string): string {
  const t = (key: Parameters<typeof publicText>[1]) => escapeHtml(publicText(locale, key))
  const nav = publicContent(locale).navigation
  const authDisabled = !publicSiteConfig.telegramLoginEnabled && !publicSiteConfig.googleLoginEnabled
  const desktopLinks: Array<[PublicRoute, string]> = [
    ['/how-it-works', nav.how], ['/cashback', nav.cashback], ['/withdrawals', nav.withdrawals], ['/faq', nav.faq],
  ]
  const mobileLinks: Array<[PublicRoute, string]> = [
    ['/', nav.home], ...desktopLinks, ['/deals', nav.deals], ['/activity', nav.activity], ['/about', nav.about], ['/support', nav.support],
  ]
  const authHref = '/app/'
  const link = ([href, label]: [PublicRoute, string]) => `<a href="${href}"${activeAttribute(route, href)}>${escapeHtml(label)}</a>`

  return `<header class="site-header" data-header>
    <nav class="nav container" aria-label="${escapeHtml(nav.explore)}">
      <a class="brand" href="/" aria-label="Cashly ${escapeHtml(nav.home)}"${activeAttribute(route, '/')}>
        <picture><source srcset="/assets/cashly-neon-logo.webp" type="image/webp" /><img src="/assets/cashly_neon_cashback_logo.png" width="181" height="60" alt="Cashly" fetchpriority="high" /></picture>
      </a>
      <div class="nav-links" data-desktop-nav>${desktopLinks.map(link).join('')}</div>
      <div class="nav-actions">
        <label class="language-control"><span class="sr-only">${t('language')}</span>${icon('globe')}
          <select data-language aria-label="${t('language')}">
            <option value="ar"${locale === 'ar' ? ' selected' : ''}>&#1575;&#1604;&#1593;&#1585;&#1576;&#1610;&#1577;</option>
            <option value="en"${locale === 'en' ? ' selected' : ''}>English</option>
            <option value="fr"${locale === 'fr' ? ' selected' : ''}>Fran&ccedil;ais</option>
          </select>
        </label>
        <a class="button button-small button-auth${authDisabled ? ' is-disabled' : ''}" data-auth-cta href="${authHref}" aria-disabled="${authDisabled}"${authDisabled ? ` title="${t('loginUnavailable')}"` : ''}>${icon('account')}<span>${t('authEntry')}</span></a>
        <button class="menu-button" type="button" data-menu-button aria-expanded="false" aria-controls="mobile-navigation" aria-label="${t('menuOpen')}">${icon('menu')}</button>
      </div>
    </nav>
    <div class="mobile-nav" id="mobile-navigation" data-mobile-nav hidden>
      ${mobileLinks.map(link).join('')}
      <a class="button button-auth${authDisabled ? ' is-disabled' : ''}" data-auth-cta href="${authHref}" aria-disabled="${authDisabled}">${icon('account')}<span>${t('authEntry')}</span></a>
    </div>
  </header>`
}

function footerLink(href: PublicRoute, label: string, route: PublicRoute | null): string {
  return `<a href="${href}"${activeAttribute(route, href)}>${escapeHtml(label)}</a>`
}

export function renderFooter(locale: PublicLocale, route: PublicRoute | null): string {
  const nav = publicContent(locale).navigation
  const t = (key: Parameters<typeof publicText>[1]) => escapeHtml(publicText(locale, key))
  return `<footer class="site-footer">
    <div class="container footer-grid footer-grid-expanded">
      <div class="footer-brand"><a class="brand" href="/" aria-label="Cashly ${escapeHtml(nav.home)}"><picture><source srcset="/assets/cashly-neon-logo.webp" type="image/webp" /><img src="/assets/cashly_neon_cashback_logo.png" width="181" height="60" alt="Cashly" loading="lazy" decoding="async" /></picture></a><p>${t('footerTagline')}</p></div>
      <div><h2>${escapeHtml(nav.explore)}</h2>${footerLink('/how-it-works', nav.how, route)}${footerLink('/cashback', nav.cashback, route)}${footerLink('/withdrawals', nav.withdrawals, route)}${footerLink('/faq', nav.faq, route)}</div>
      <div><h2>${escapeHtml(nav.company)}</h2>${footerLink('/about', nav.about, route)}${footerLink('/deals', nav.deals, route)}${footerLink('/activity', nav.activity, route)}${footerLink('/support', nav.support, route)}</div>
      <div><h2>${escapeHtml(nav.customerRules)}</h2>${footerLink('/privacy', nav.privacy, route)}${footerLink('/terms', nav.terms, route)}<a href="${publicSiteConfig.links.official}" ${external}>${t('official')}</a><a href="${publicSiteConfig.links.bot}" ${external}>${t('bot')}</a></div>
    </div>
    <div class="container footer-bottom"><span>&copy; ${new Date().getUTCFullYear()} Cashly</span><span>${t('footerNote')}</span></div>
  </footer>`
}

export function renderAuthToast(locale: PublicLocale): string {
  return `<div class="toast" data-auth-toast role="status" aria-live="polite" hidden>${escapeHtml(publicText(locale, 'loginUnavailable'))}</div>`
}
