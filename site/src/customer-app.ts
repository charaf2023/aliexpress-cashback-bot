import { publicSiteConfig, telegramAuthHref } from './config'
import { appText, type CustomerAppTextKey } from './customer-app-i18n'
import type {
  CustomerAccountResponse,
  CustomerCashbackResponse,
  CustomerDashboardResponse,
  CustomerMeResponse,
  CustomerOrderResponseItem,
  CustomerOrdersResponse,
  CustomerOrderStatus,
  CustomerWithdrawalsResponse,
  CustomerWithdrawalStatus,
} from './customer-app-types'
import { normalizePublicLocale, type PublicLocale } from './i18n'

export const customerAppRoutes = ['/app', '/app/orders', '/app/cashback', '/app/withdrawals', '/app/account'] as const
export type CustomerAppRoute = typeof customerAppRoutes[number]

function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]!)
}

export function normalizeCustomerAppRoute(pathname: string): CustomerAppRoute {
  const normalized = pathname !== '/app' && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return customerAppRoutes.includes(normalized as CustomerAppRoute) ? normalized as CustomerAppRoute : '/app'
}

export function formatCustomerUsd(value: string): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match) throw new Error('Invalid customer money value.')
  const whole = BigInt(match[1])
  const fraction = match[2] ?? ''
  let cents = whole * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))
  if ((fraction[2] ?? '0') >= '5') cents += 1n
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

const icon = (name: 'home' | 'orders' | 'cashback' | 'withdrawals' | 'account' | 'shop' | 'logout' | 'menu') => {
  const paths = {
    home: '<path d="M3 11.5 12 4l9 7.5v8a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    orders: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2z"/><path d="M8 8h8M8 12h8"/>',
    cashback: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5h-5a2 2 0 0 0 0 4h3a2 2 0 0 1 0 4h-5M12 6v12"/>',
    withdrawals: '<path d="M12 3v12m0 0 5-5m-5 5-5-5M4 21h16"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    shop: '<path d="M4 8h16l-1 13H5zM8 8a4 4 0 0 1 8 0"/>',
    logout: '<path d="M10 5H5v14h5M14 8l4 4-4 4m4-4H9"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  } as const
  return `<svg class="app-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
}

function navigation(locale: PublicLocale, active: CustomerAppRoute): string {
  const links: Array<[CustomerAppRoute, CustomerAppTextKey, Parameters<typeof icon>[0]]> = [
    ['/app', 'dashboard', 'home'], ['/app/orders', 'orders', 'orders'], ['/app/cashback', 'cashback', 'cashback'],
    ['/app/withdrawals', 'withdrawals', 'withdrawals'], ['/app/account', 'account', 'account'],
  ]
  return links.map(([href, key, iconName]) => `<a href="${href}" class="customer-nav-link${active === href ? ' is-active' : ''}"${active === href ? ' aria-current="page"' : ''}>${icon(iconName)}<span>${appText(locale, key)}</span></a>`).join('')
}

function shell(locale: PublicLocale, route: CustomerAppRoute, content: string, preview = false): string {
  const nav = navigation(locale, route)
  return `<div class="customer-app" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
    <a class="skip-link" href="#customer-content">${appText(locale, 'skip')}</a>
    ${preview ? `<div class="customer-preview-banner" role="status">${appText(locale, 'preview')}</div>` : ''}
    <header class="customer-topbar">
      <a href="/app" class="customer-brand" aria-label="Cashly"><img src="/assets/cashly-neon-logo.webp" alt="Cashly" width="162" height="66"></a>
      <button class="customer-menu-button" type="button" data-customer-menu aria-expanded="false" aria-controls="customer-mobile-nav" aria-label="${appText(locale, 'menu')}">${icon('menu')}</button>
      <div class="customer-topbar-title">${escapeHtml(appText(locale, 'appName'))}</div>
      <button class="customer-logout customer-button customer-button--ghost" type="button" data-customer-logout>${icon('logout')}<span>${appText(locale, 'logout')}</span></button>
    </header>
    <div class="customer-layout">
      <aside class="customer-sidebar" aria-label="${escapeHtml(appText(locale, 'appName'))}"><nav>${nav}</nav><div class="customer-sidebar-glow" aria-hidden="true"></div></aside>
      <nav class="customer-mobile-nav" id="customer-mobile-nav" data-customer-mobile-nav hidden>${nav}<button type="button" class="customer-nav-link customer-nav-logout" data-customer-logout>${icon('logout')}<span>${appText(locale, 'logout')}</span></button></nav>
      <main id="customer-content" class="customer-content" tabindex="-1">${content}</main>
    </div>
  </div>`
}

function metricCard(label: string, value: string, tone: string, iconName: 'cashback' | 'withdrawals'): string {
  return `<article class="customer-metric customer-neon-card customer-tone-${tone}">${icon(iconName)}<span>${escapeHtml(label)}</span><strong dir="ltr">${escapeHtml(formatCustomerUsd(value))}</strong></article>`
}

function pageHeading(title: string, intro: string): string {
  return `<div class="customer-page-heading"><div><p class="customer-eyebrow">Cashly</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(intro)}</p></div></div>`
}

export function renderCustomerLoading(locale: PublicLocale, route: CustomerAppRoute): string {
  return shell(locale, route, `<div class="customer-loading" role="status" aria-live="polite"><span class="customer-loader" aria-hidden="true"></span><p>${appText(locale, 'loading')}</p><div class="customer-skeleton-grid" aria-hidden="true"><span></span><span></span><span></span></div></div>`)
}

export function renderCustomerLogin(locale: PublicLocale): string {
  const href = telegramAuthHref('/app')
  const unavailable = !publicSiteConfig.telegramLoginEnabled
  return `<main class="customer-login" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}>
    <section class="customer-login-card customer-neon-card">
      <img class="customer-login-logo" src="/assets/cashly-neon-logo.webp" alt="Cashly" width="210" height="86">
      <img class="customer-login-mascot" src="/assets/cashly-mascot-medium.webp" alt="" width="240" height="240">
      <h1>${appText(locale, 'signInTitle')}</h1><p>${appText(locale, 'signInText')}</p>
      <a class="customer-button customer-button--primary${unavailable ? ' is-disabled' : ''}" href="${href}" data-customer-login${unavailable ? ' aria-disabled="true"' : ''}>${appText(locale, 'continueTelegram')}</a>
      ${unavailable ? `<p class="customer-auth-note" role="status">${appText(locale, 'loginUnavailable')}</p>` : ''}
      <a class="customer-back-public" href="/">Cashly</a>
    </section>
  </main>`
}

function renderDashboard(locale: PublicLocale, data: CustomerDashboardResponse): string {
  return `${pageHeading(appText(locale, 'welcome'), appText(locale, 'welcomeText'))}
    <section class="customer-metrics" aria-label="${appText(locale, 'cashback')}">
      ${metricCard(appText(locale, 'available'), data.balance.availableUsd, 'green', 'cashback')}
      ${metricCard(appText(locale, 'processing'), data.balance.processingUsd, 'blue', 'cashback')}
      ${metricCard(appText(locale, 'total'), data.balance.totalUsd, 'violet', 'cashback')}
    </section>
    <section class="customer-action-grid">
      <a class="customer-action customer-neon-card" href="/app/orders">${icon('orders')}<span><strong>${appText(locale, 'myOrders')}</strong><small>${data.counts.trackedOrderCount}</small></span><b>${appText(locale, 'view')}</b></a>
      <a class="customer-action customer-neon-card" href="/app/cashback">${icon('cashback')}<span><strong>${appText(locale, 'myCashback')}</strong><small dir="ltr">${formatCustomerUsd(data.balance.availableUsd)}</small></span><b>${appText(locale, 'view')}</b></a>
      <a class="customer-action customer-neon-card" href="/app/withdrawals">${icon('withdrawals')}<span><strong>${appText(locale, 'myWithdrawals')}</strong><small>${data.counts.withdrawalCount}</small></span><b>${appText(locale, 'view')}</b></a>
      <a class="customer-action customer-action--shop customer-neon-card" href="${publicSiteConfig.links.bot}" target="_blank" rel="noopener noreferrer">${icon('shop')}<span><strong>${appText(locale, 'shop')}</strong><small>${appText(locale, 'shopHint')}</small></span></a>
    </section>`
}

function orderStatus(locale: PublicLocale, status: CustomerOrderStatus): string {
  return appText(locale, `status_${status}` as CustomerAppTextKey)
}

function renderOrder(locale: PublicLocale, order: CustomerOrderResponseItem): string {
  const summary = Object.entries(order.summary).map(([key, amount]) => amount ? `<li><span>${escapeHtml(orderStatus(locale, key === 'availableUsd' ? 'available' : key === 'withdrawalInProgressUsd' ? 'withdrawal_in_progress' : key === 'withdrawnUsd' ? 'withdrawn' : 'processing'))}</span><strong dir="ltr">${formatCustomerUsd(amount)}</strong></li>` : '').join('')
  return `<article class="customer-order customer-neon-card"><div class="customer-order-head"><span>${icon('orders')}</span><div><h2>${appText(locale, 'order')}</h2><p>${appText(locale, 'reference')}: <b dir="ltr">${escapeHtml(order.reference)}</b></p></div><span class="customer-status customer-status-${order.status}">${escapeHtml(orderStatus(locale, order.status))}</span></div><p class="customer-order-date">${appText(locale, 'orderDate')}: ${escapeHtml(order.date)}</p>${summary ? `<ul class="customer-order-summary">${summary}</ul>` : ''}</article>`
}

function renderOrders(locale: PublicLocale, data: CustomerOrdersResponse): string {
  const body = data.items.length
    ? `<div class="customer-order-list">${data.items.map((item) => renderOrder(locale, item)).join('')}</div>`
    : `<div class="customer-empty customer-neon-card">${icon('orders')}<h2>${appText(locale, 'emptyOrders')}</h2><a class="customer-button customer-button--primary" href="${publicSiteConfig.links.bot}" target="_blank" rel="noopener noreferrer">${appText(locale, 'shop')}</a></div>`
  const pagination = data.totalPages > 1 ? `<nav class="customer-pagination" aria-label="${appText(locale, 'orders')}"><a class="customer-button customer-button--ghost${data.page <= 1 ? ' is-disabled' : ''}" href="/app/orders?page=${data.page - 1}"${data.page <= 1 ? ' aria-disabled="true"' : ''}>${appText(locale, 'previous')}</a><span>${appText(locale, 'page')} ${data.page} ${appText(locale, 'of')} ${data.totalPages}</span><a class="customer-button customer-button--ghost${data.page >= data.totalPages ? ' is-disabled' : ''}" href="/app/orders?page=${data.page + 1}"${data.page >= data.totalPages ? ' aria-disabled="true"' : ''}>${appText(locale, 'next')}</a></nav>` : ''
  return `${pageHeading(appText(locale, 'ordersTitle'), appText(locale, 'ordersIntro'))}${body}${pagination}`
}

function renderCashback(locale: PublicLocale, data: CustomerCashbackResponse): string {
  const balance = data.balance
  return `${pageHeading(appText(locale, 'cashbackTitle'), appText(locale, 'cashbackIntro'))}<section class="customer-metrics customer-metrics--four">${metricCard(appText(locale, 'available'), balance.availableUsd, 'green', 'cashback')}${metricCard(appText(locale, 'processing'), balance.processingUsd, 'blue', 'cashback')}${metricCard(appText(locale, 'total'), balance.totalUsd, 'violet', 'cashback')}${metricCard(appText(locale, 'paid'), balance.paidUsd, 'gold', 'withdrawals')}</section><section class="customer-balance-details customer-neon-card"><div><span>${appText(locale, 'minimum')}</span><strong dir="ltr">${formatCustomerUsd(balance.minimumWithdrawalUsd)}</strong></div><p class="customer-readiness ${balance.canRequestWithdrawal ? 'is-ready' : ''}">${balance.canRequestWithdrawal ? appText(locale, 'ready') : appText(locale, 'notReady')}</p>${balance.excludedNonUsdItemCount ? `<p>${appText(locale, 'excluded')}: ${balance.excludedNonUsdItemCount}</p>` : ''}</section>`
}

function withdrawalStatus(locale: PublicLocale, status: CustomerWithdrawalStatus): string {
  return appText(locale, `withdrawal_${status}` as CustomerAppTextKey)
}

function renderWithdrawals(locale: PublicLocale, data: CustomerWithdrawalsResponse): string {
  const body = data.items.length ? `<div class="customer-withdrawal-list">${data.items.map((item) => `<article class="customer-withdrawal customer-neon-card"><div>${icon('withdrawals')}<strong dir="ltr">${formatCustomerUsd(item.amountUsd)}</strong></div><dl><div><dt>${appText(locale, 'status')}</dt><dd class="customer-status customer-status-${item.status}">${withdrawalStatus(locale, item.status)}</dd></div><div><dt>${appText(locale, 'method')}</dt><dd>${appText(locale, `method_${item.method}` as CustomerAppTextKey)}${item.methodContext ? ` · ${escapeHtml(item.methodContext)}` : ''}</dd></div><div><dt>${appText(locale, 'requestedDate')}</dt><dd>${escapeHtml(item.requestedDate)}</dd></div></dl></article>`).join('')}</div>` : `<div class="customer-empty customer-neon-card">${icon('withdrawals')}<h2>${appText(locale, 'emptyWithdrawals')}</h2></div>`
  return `${pageHeading(appText(locale, 'withdrawalsTitle'), appText(locale, 'withdrawalsIntro'))}${body}<button class="customer-button customer-button--primary customer-disabled-action" type="button" disabled>${appText(locale, 'withdrawComing')}</button>`
}

function renderAccount(locale: PublicLocale, data: CustomerAccountResponse): string {
  return `${pageHeading(appText(locale, 'accountTitle'), appText(locale, 'accountIntro'))}<section class="customer-account-grid"><article class="customer-neon-card customer-account-language">${icon('account')}<span>${appText(locale, 'language')}</span><strong>${appText(locale, 'languageValue')}</strong><p>${appText(locale, 'languageNote')}</p></article><article class="customer-neon-card customer-account-stat">${icon('orders')}<span>${appText(locale, 'orderCount')}</span><strong>${data.counts.trackedOrderCount}</strong></article><article class="customer-neon-card customer-account-stat">${icon('withdrawals')}<span>${appText(locale, 'withdrawalCount')}</span><strong>${data.counts.withdrawalCount}</strong></article><article class="customer-neon-card customer-account-privacy"><span>🛡️</span><p>${appText(locale, 'noPrivateData')}</p></article></section>`
}

function renderError(locale: PublicLocale, route: CustomerAppRoute): string {
  return shell(locale, route, `<div class="customer-error customer-neon-card" role="alert"><h1>${appText(locale, 'loadError')}</h1><button class="customer-button customer-button--primary" type="button" data-customer-retry>${appText(locale, 'retry')}</button></div>`)
}

function zeroBalance() {
  return { availableUsd: '0', processingUsd: '0', totalUsd: '0', paidUsd: '0', minimumWithdrawalUsd: '5.00', canRequestWithdrawal: false, remainingToMinimumUsd: '5.00', excludedNonUsdItemCount: 0 }
}

function previewData(route: CustomerAppRoute, locale: PublicLocale) {
  if (route === '/app') return { locale, balance: zeroBalance(), counts: { trackedOrderCount: 0, withdrawalCount: 0 } }
  if (route === '/app/orders') return { items: [], page: 1, totalPages: 1, total: 0 }
  if (route === '/app/cashback') return { locale, balance: zeroBalance() }
  if (route === '/app/withdrawals') return { locale, items: [] }
  return { locale, counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance() }
}

function contentFor(route: CustomerAppRoute, locale: PublicLocale, data: unknown): string {
  if (route === '/app') return renderDashboard(locale, data as CustomerDashboardResponse)
  if (route === '/app/orders') return renderOrders(locale, data as CustomerOrdersResponse)
  if (route === '/app/cashback') return renderCashback(locale, data as CustomerCashbackResponse)
  if (route === '/app/withdrawals') return renderWithdrawals(locale, data as CustomerWithdrawalsResponse)
  return renderAccount(locale, data as CustomerAccountResponse)
}

export function renderCustomerAppPage(
  route: CustomerAppRoute,
  locale: PublicLocale,
  data: unknown,
  preview = false,
): string {
  return shell(locale, route, contentFor(route, locale, data), preview)
}

function endpointFor(route: CustomerAppRoute): string {
  if (route === '/app') return '/api/customer/dashboard'
  const page = route === '/app/orders' ? new URLSearchParams(location.search).get('page') : null
  return `/api/customer/${route.slice('/app/'.length)}${page ? `?page=${encodeURIComponent(page)}` : ''}`
}

function csrfCookie(): string | null {
  for (const item of document.cookie.split(';')) {
    const [name, ...value] = item.trim().split('=')
    if (name === '__Host-cashly_csrf') return value.join('=') || null
  }
  return null
}

function installCustomerInteractions(root: HTMLElement, rerender: () => void): void {
  const menu = root.querySelector<HTMLButtonElement>('[data-customer-menu]')
  const mobile = root.querySelector<HTMLElement>('[data-customer-mobile-nav]')
  const close = () => {
    if (!menu || !mobile) return
    mobile.hidden = true
    menu.setAttribute('aria-expanded', 'false')
  }
  menu?.addEventListener('click', () => {
    if (!mobile) return
    mobile.hidden = !mobile.hidden
    menu.setAttribute('aria-expanded', String(!mobile.hidden))
    if (!mobile.hidden) mobile.querySelector<HTMLElement>('a')?.focus()
  })
  root.querySelectorAll('[data-customer-logout]').forEach((button) => button.addEventListener('click', async () => {
    const csrf = csrfCookie()
    if (!csrf) { rerender(); return }
    const result = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: '{}' })
    if (result.ok) location.assign('/')
    else rerender()
  }))
  root.querySelector<HTMLElement>('[data-customer-retry]')?.addEventListener('click', rerender)
  root.querySelector<HTMLAnchorElement>('[data-customer-login][aria-disabled="true"]')?.addEventListener('click', (event) => event.preventDefault())
  document.onkeydown = (event) => { if (event.key === 'Escape') close() }
}

export async function initializeCustomerApp(root: HTMLElement, pathname = location.pathname): Promise<void> {
  const route = normalizeCustomerAppRoute(pathname)
  const query = new URLSearchParams(location.search)
  const preview = import.meta.env.DEV && query.get('cashly_preview') === 'empty'

  const run = async () => {
    let locale: PublicLocale = preview ? normalizePublicLocale(query.get('locale')) : 'ar'
    document.documentElement.lang = locale
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
    document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute('content', 'noindex,nofollow')
    document.title = `Cashly · ${appText(locale, 'appName')}`
    root.innerHTML = renderCustomerLoading(locale, route)
    installCustomerInteractions(root, run)
    try {
      let data: unknown
      if (preview) {
        data = previewData(route, locale)
      } else {
        const meResponse = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
        if (meResponse.status === 401) {
          root.innerHTML = renderCustomerLogin(locale)
          installCustomerInteractions(root, run)
          return
        }
        if (!meResponse.ok) throw new Error('session unavailable')
        const me = await meResponse.json() as CustomerMeResponse
        locale = normalizePublicLocale(me.locale)
        document.documentElement.lang = locale
        document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
        const response = await fetch(endpointFor(route), { credentials: 'same-origin', cache: 'no-store' })
        if (response.status === 401) {
          root.innerHTML = renderCustomerLogin(locale)
          installCustomerInteractions(root, run)
          return
        }
        if (!response.ok) throw new Error('customer read unavailable')
        data = await response.json()
      }
      root.innerHTML = renderCustomerAppPage(route, locale, data, preview)
      installCustomerInteractions(root, run)
    } catch {
      root.innerHTML = renderError(locale, route)
      installCustomerInteractions(root, run)
    }
  }
  await run()
}
