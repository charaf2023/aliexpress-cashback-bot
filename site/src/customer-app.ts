import { googleAuthHref, publicSiteConfig, telegramAuthHref } from './config'
import { customerRequests } from './customer-requests'
import { captureAcquisitionEntry } from './acquisition-bootstrap'
import { trackMetaCashlyFunnelEvent, trackMetaCompleteRegistration, trackMetaPageView } from './meta-pixel'
import { pendingOrderResultText, renderShopEstimate, type ShopEstimate } from './public-shop'
import { renderDealsPage, renderPromotionHeroHome, promoWords, type HomePromotionHeroResponse, type HomePromotionsResponse } from './customer-promotions'
import { appText, featureUnavailableText, type CustomerAppTextKey } from './customer-app-i18n'
import type {
  CustomerAccountResponse,
  CustomerCashbackResponse,
  CustomerDashboardResponse,
  CustomerMeResponse,
  CustomerOrderResponseItem,
  CustomerOrdersResponse,
  CustomerOrderMilestone,
  CustomerOrderStatus,
  CustomerNotificationInboxResponse,
  CustomerWithdrawalsResponse,
  CustomerWithdrawalStatus,
  CustomerWithdrawalField,
} from './customer-app-types'
import { normalizePublicLocale, persistPublicLocale, type PublicLocale } from './i18n'
import {
  DESTINATION_COUNTRIES,
  destinationCountryFlag,
  destinationCountryName,
} from '../../src/countries/catalog'

export const customerAppRoutes = ['/app', '/app/deals', '/app/balance', '/app/shop', '/app/orders/add', '/app/orders', '/app/cashback', '/app/withdrawals', '/app/notifications', '/app/support', '/app/account'] as const
export type CustomerAppRoute = typeof customerAppRoutes[number] | `/app/orders/${string}` | `/app/support/${string}`
export const countryOnboardingRoute = '/auth/onboarding/country'

function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]!)
}

export function normalizeCustomerAppRoute(pathname: string): CustomerAppRoute {
  const normalized = pathname !== '/app' && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  if (/^\/app\/orders\/[0-9a-f-]{36}$/i.test(normalized)) return normalized as `/app/orders/${string}`
  if (/^\/app\/support\/[0-9a-f-]{36}$/i.test(normalized)) return normalized as `/app/support/${string}`
  return customerAppRoutes.includes(normalized as (typeof customerAppRoutes)[number]) ? normalized as CustomerAppRoute : '/app'
}

export function safeCountryOnboardingReturn(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/app/'
  let target: URL
  try { target = new URL(value, 'https://cashly.invalid') } catch { return '/app/' }
  if (target.origin !== 'https://cashly.invalid' || target.hash) return '/app/'
  const canonicalPath = target.pathname !== '/app' && target.pathname.endsWith('/')
    ? target.pathname.slice(0, -1) : target.pathname
  if (normalizeCustomerAppRoute(target.pathname) !== canonicalPath) return '/app/'
  return `${target.pathname === '/app' ? '/app/' : target.pathname}${target.search}`
}

export function countryOnboardingLocation(destinationConfirmed: boolean, intendedPath: string): string | null {
  if (destinationConfirmed) return null
  const intended = safeCountryOnboardingReturn(intendedPath)
  return `${countryOnboardingRoute}?return_to=${encodeURIComponent(intended)}`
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

const icon = (name: 'home' | 'orders' | 'cashback' | 'withdrawals' | 'account' | 'shop' | 'support' | 'notifications' | 'logout' | 'menu' | 'google' | 'telegram') => {
  const paths = {
    home: '<path d="M3 11.5 12 4l9 7.5v8a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    orders: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2z"/><path d="M8 8h8M8 12h8"/>',
    cashback: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5h-5a2 2 0 0 0 0 4h3a2 2 0 0 1 0 4h-5M12 6v12"/>',
    withdrawals: '<path d="M12 3v12m0 0 5-5m-5 5-5-5M4 21h16"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    shop: '<path d="M4 8h16l-1 13H5zM8 8a4 4 0 0 1 8 0"/>',
    support: '<path d="M4 5h16v12H8l-4 4z"/><path d="M8 9h8M8 13h5"/>',
    notifications: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
    logout: '<path d="M10 5H5v14h5M14 8l4 4-4 4m4-4H9"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    google: '<path d="M21 12.2c0-.7-.1-1.4-.2-2H12v3.7h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3.1c1.8-1.7 2.7-4.1 2.7-7Z"/><path d="M12 21c2.5 0 4.7-.8 6.3-2.2l-3.1-2.4c-.9.6-2 .9-3.2.9-2.4 0-4.5-1.6-5.2-3.8H3.6v2.5A9.5 9.5 0 0 0 12 21Z"/><path d="M6.8 13.5a5.7 5.7 0 0 1 0-3V8H3.6a9.5 9.5 0 0 0 0 8l3.2-2.5Z"/><path d="M12 6.7c1.4 0 2.6.5 3.6 1.4l2.7-2.7A9 9 0 0 0 3.6 8l3.2 2.5A5.5 5.5 0 0 1 12 6.7Z"/>',
    telegram: '<path d="m21 3-4 18-6-5-4 3 1-6 9-7-11 5-5-2 20-6Z"/>',
  } as const
  return `<svg class="app-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
}

const unreadWords:Record<PublicLocale,{item:string}>={ar:{item:'غير مقروء'},en:{item:'Unread'},fr:{item:'Non lu'}}
const unreadCountLabel=(locale:PublicLocale,count:number)=>locale==='ar'?`${count} من الإشعارات غير المقروءة`:locale==='fr'?`${count} notification${count===1?' non lue':'s non lues'}`:`${count} unread notification${count===1?'':'s'}`
function unreadBadge(locale:PublicLocale,count:number):string{
  if(count<1)return''
  const display=count>9?'9+':String(count)
  return `<span class="customer-unread-badge" data-customer-unread-count aria-label="${unreadCountLabel(locale,count)}">${display}</span>`
}

function navigation(locale: PublicLocale, active: CustomerAppRoute): string {
  const links: Array<[CustomerAppRoute, CustomerAppTextKey, Parameters<typeof icon>[0]]> = [
    ['/app', 'dashboard', 'home'], ['/app/balance', 'balance', 'cashback'], ['/app/shop', 'shopPage', 'shop'], ['/app/orders/add', 'addOrder', 'orders'], ['/app/orders', 'orders', 'orders'], ['/app/cashback', 'cashback', 'cashback'],
    ['/app/withdrawals', 'withdrawals', 'withdrawals'], ['/app/support', 'support', 'telegram'], ['/app/account', 'account', 'account'],
  ]
  return links.map(([href, key, iconName]) => {
    const selected = active === href
      || (href === '/app/orders' && /^\/app\/orders\/[0-9a-f-]{36}$/i.test(active))
      || (href === '/app/support' && active.startsWith('/app/support/'))
    return `<a href="${href === '/app/support' ? publicSiteConfig.links.bot : href}"${href === '/app/support' ? ' target="_blank" rel="noopener noreferrer"' : ''} class="customer-nav-link${selected ? ' is-active' : ''}" aria-label="${escapeHtml(appText(locale, key))}" title="${escapeHtml(appText(locale, key))}"${selected ? ' aria-current="page"' : ''}>${icon(iconName)}<span>${appText(locale, key)}</span></a>`
  }).join('')
}

function notificationBell(locale: PublicLocale, active: CustomerAppRoute, unreadCount: number): string {
  const selected = active === '/app/notifications'
  const label = unreadCount > 0
    ? `${appText(locale, 'notifications')}, ${unreadCountLabel(locale, unreadCount)}`
    : appText(locale, 'notifications')
  return `<a href="/app/notifications" class="customer-notification-bell${selected ? ' is-active' : ''}" aria-label="${escapeHtml(label)}"${selected ? ' aria-current="page"' : ''}>${icon('notifications')}${unreadBadge(locale, unreadCount)}</a>`
}

function customerLanguageControl(locale: PublicLocale): string {
  const label = escapeHtml(appText(locale, 'changeLanguage'))
  return `<form class="customer-language-control" data-locale-form aria-label="${label}"><span class="customer-language-glyph" aria-hidden="true">🌐</span><label class="sr-only" for="customer-language">${label}</label><select id="customer-language" name="locale" aria-label="${label}"><option value="ar"${locale === 'ar' ? ' selected' : ''}>العربية</option><option value="en"${locale === 'en' ? ' selected' : ''}>English</option><option value="fr"${locale === 'fr' ? ' selected' : ''}>Français</option></select><span class="sr-only" data-locale-result role="status" aria-live="polite"></span></form>`
}

function shell(locale: PublicLocale, route: CustomerAppRoute, content: string, preview = false,unreadCount=0): string {
  const nav = navigation(locale, route)
  return `<div class="customer-app" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
    <a class="skip-link" href="#customer-content">${appText(locale, 'skip')}</a>
    ${preview ? `<div class="customer-preview-banner" role="status">${appText(locale, 'preview')}</div>` : ''}
    <header class="customer-topbar">
      <a href="/app" class="customer-brand" aria-label="Cashly"><img src="/assets/cashly-neon-logo.webp" alt="Cashly" width="162" height="66"></a>
      <button class="customer-menu-button" type="button" data-customer-menu aria-expanded="false" aria-controls="customer-mobile-nav" aria-label="${appText(locale, 'menu')}">${icon('menu')}</button>
      <div class="customer-topbar-title">${escapeHtml(appText(locale, 'appName'))}</div>
      <div class="customer-topbar-actions">${notificationBell(locale, route, unreadCount)}${customerLanguageControl(locale)}<button class="customer-logout customer-button customer-button--ghost" type="button" data-customer-logout>${icon('logout')}<span>${appText(locale, 'logout')}</span></button></div>
    </header>
    <div class="customer-layout" data-customer-layout>
      <aside class="customer-sidebar" aria-label="${escapeHtml(appText(locale, 'appName'))}"><button class="customer-sidebar-toggle" type="button" data-customer-sidebar-toggle aria-expanded="false" aria-controls="customer-sidebar-navigation" aria-label="${escapeHtml(appText(locale, 'expandNavigation'))}" title="${escapeHtml(appText(locale, 'expandNavigation'))}"><svg class="customer-sidebar-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg></button><nav id="customer-sidebar-navigation">${nav}</nav><div class="customer-sidebar-glow" aria-hidden="true"></div></aside>
      <button class="customer-mobile-nav-backdrop" type="button" data-customer-mobile-close aria-label="${escapeHtml(appText(locale, 'closeMenu'))}" hidden></button>
      <nav class="customer-mobile-nav" id="customer-mobile-nav" data-customer-mobile-nav aria-label="${escapeHtml(appText(locale, 'appName'))}" hidden><button type="button" class="customer-mobile-nav-close" data-customer-mobile-close aria-label="${escapeHtml(appText(locale, 'closeMenu'))}">×</button>${nav}<button type="button" class="customer-nav-link customer-nav-logout" data-customer-logout>${icon('logout')}<span>${appText(locale, 'logout')}</span></button></nav>
      <main id="customer-content" class="customer-content" tabindex="-1">${content}</main>
    </div>
  </div>`
}

function metricCard(label: string, value: string, tone: string, iconName: 'cashback' | 'withdrawals', note?: string): string {
  return `<article class="customer-metric customer-neon-card customer-tone-${tone}">${icon(iconName)}<span>${escapeHtml(label)}</span><strong dir="ltr">${escapeHtml(formatCustomerUsd(value))}</strong>${note ? `<small class="customer-metric-note"><b aria-hidden="true">i</b>${escapeHtml(note)}</small>` : ''}</article>`
}

const balanceExplanations: Record<PublicLocale, { available: string; estimated: string; processing: string; total: string }> = {
  ar: {
    available: 'كاش باك متاح للسحب عند بلوغ الحد الأدنى.',
    estimated: 'تقدير أولي من طلباتك؛ غير مؤكد ولا يمكن سحبه. قد يتغير أو يختفي.',
    processing: 'كاش باك قيد المتابعة أو انتظار الإتاحة، ويشمل المبالغ المحجوزة للسحب. لا يمكنك سحبه مرة ثانية الآن.',
    total: 'مجموع المتاح وقيد المعالجة؛ ليس رصيدا إضافيا قابلا للسحب.',
  },
  en: {
    available: 'Cashback available to withdraw once the minimum is met.',
    estimated: 'An early order estimate, not confirmed or withdrawable. It can change or disappear.',
    processing: 'Cashback still progressing toward availability, including amounts already reserved for withdrawal. It cannot be withdrawn again now.',
    total: 'Available plus processing cashback, not extra withdrawable money.',
  },
  fr: {
    available: 'Cashback retirable une fois le minimum atteint.',
    estimated: 'Estimation provisoire de vos commandes, non confirmée ni retirable. Elle peut changer ou disparaître.',
    processing: 'Cashback en attente, y compris les montants déjà réservés pour un retrait. Vous ne pouvez pas le retirer à nouveau maintenant.',
    total: 'Somme du cashback disponible et en cours, pas un montant retirable supplémentaire.',
  },
}
const balanceShort: typeof balanceExplanations = {
  ar: { available: 'يسحب بعد بلوغ الحد الأدنى', estimated: 'تقديري وغير قابل للسحب', processing: 'غير متاح للسحب الآن', total: 'المتاح + قيد المعالجة' },
  en: { available: 'Withdraw after the minimum', estimated: 'Estimate; not withdrawable', processing: 'Not withdrawable now', total: 'Available + processing' },
  fr: { available: 'Retrait après le minimum', estimated: 'Estimation, non retirable', processing: 'Non retirable pour le moment', total: 'Disponible + en cours' },
}

type CustomerHomeData = { promotion: HomePromotionHeroResponse; dashboard: CustomerDashboardResponse }

function renderBalanceQuad(locale: PublicLocale, data: CustomerDashboardResponse, compact: boolean): string {
  const note = (compact ? balanceShort : balanceExplanations)[locale]
  return `<section class="customer-metrics customer-metrics--four${compact ? ' customer-dashboard-quad' : ''}" aria-label="${escapeHtml(appText(locale, 'balance'))}">
    ${metricCard(appText(locale, 'available'), data.balance.availableUsd, 'green', 'cashback', note.available)}
    ${metricCard(appText(locale, 'estimatedEarnings'), data.estimatedEarningsUsd, 'emerald', 'cashback', note.estimated)}
    ${metricCard(appText(locale, 'processing'), data.balance.processingUsd, 'blue', 'cashback', note.processing)}
    ${metricCard(appText(locale, 'total'), data.balance.totalUsd, 'violet', 'cashback', note.total)}
  </section>`
}

function renderCustomerHome(locale: PublicLocale, data: CustomerHomeData): string {
  return `<div class="customer-dashboard">
    ${renderBalanceQuad(locale, data.dashboard, true)}
    <nav class="customer-dashboard-shortcuts" aria-label="${escapeHtml(appText(locale, 'dashboard'))}"><a href="/app/balance">${escapeHtml(appText(locale, 'balance'))} →</a><a href="/app/orders">${escapeHtml(appText(locale, 'myOrders'))} →</a></nav>
    <div class="customer-dashboard-actions">
      <section class="customer-form-card customer-neon-card customer-dashboard-action customer-shop-flow"><h2>${escapeHtml(appText(locale, 'shopPage'))}</h2><form data-shop-form aria-busy="false"><label>${escapeHtml(appText(locale, 'productLink'))}<input name="productUrl" type="url" inputmode="url" required maxlength="2048" autocomplete="off" placeholder="https://www.aliexpress.com/item/…"></label><button class="customer-button customer-button--orange customer-shop-submit" type="submit" data-shop-submit><span class="customer-button-spinner" aria-hidden="true"></span><span data-shop-submit-label>${escapeHtml(appText(locale, 'createOffers'))}</span></button></form><div class="customer-result customer-shop-feedback" data-shop-feedback aria-live="polite"></div><div class="customer-shop-inline-result customer-shop-offers" data-shop-result aria-live="polite"></div></section>
      <section class="customer-form-card customer-neon-card customer-dashboard-action"><h2>${escapeHtml(appText(locale, 'addOrderTitle'))}</h2><form data-order-claim-form><label>${escapeHtml(appText(locale, 'orderIdLabel'))}<input name="orderId" type="text" inputmode="numeric" pattern="[0-9]{10,30}" minlength="10" maxlength="30" required autocomplete="off"></label><button class="customer-button customer-button--orange" type="submit">${escapeHtml(appText(locale, 'addOrderAction'))}</button></form><div class="customer-result" data-order-claim-result aria-live="polite"></div></section>
    </div>
    <section class="customer-dashboard-promotion">${renderPromotionHeroHome(locale, data.promotion)}</section>
  </div>`
}

function pageHeading(title: string, intro: string): string {
  return `<div class="customer-page-heading"><div><p class="customer-eyebrow">Cashly</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(intro)}</p></div></div>`
}

export function renderCustomerLoading(locale: PublicLocale, route: CustomerAppRoute): string {
  return shell(locale, route, `<div class="customer-loading" role="status" aria-live="polite"><span class="customer-loader" aria-hidden="true"></span><p>${appText(locale, 'loading')}</p><div class="customer-skeleton-grid" aria-hidden="true"><span></span><span></span><span></span></div></div>`)
}

export function renderCustomerLogin(locale: PublicLocale, preview = false): string {
  const href = telegramAuthHref('/app')
  const telegramUnavailable = !preview && !publicSiteConfig.telegramLoginEnabled
  const googleUnavailable = !preview && !publicSiteConfig.googleLoginEnabled
  return `<main class="customer-login" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}>
    <section class="customer-login-card customer-neon-card">
      <img class="customer-login-logo" src="/assets/cashly-neon-logo.webp" alt="Cashly" width="210" height="86">
      <img class="customer-login-mascot" src="/assets/cashly-mascot-medium.webp" alt="" width="240" height="240">
      <h1>${appText(locale, 'signInTitle')}</h1><p>${appText(locale, 'signInText')}</p>
      <div class="customer-login-methods">
        <a class="customer-button customer-button--google${googleUnavailable ? ' is-disabled' : ''}" href="${googleAuthHref('/app', locale)}" data-customer-login${googleUnavailable ? ' aria-disabled="true"' : ''}>${icon('google')}<span>${appText(locale, 'continueGoogle')}</span></a>
        <a class="customer-button customer-button--primary${telegramUnavailable ? ' is-disabled' : ''}" href="${href}" data-customer-login${telegramUnavailable ? ' aria-disabled="true"' : ''}>${icon('telegram')}<span>${appText(locale, 'continueTelegram')}</span></a>
      </div>
      ${telegramUnavailable && googleUnavailable ? `<p class="customer-auth-note" role="status">${appText(locale, 'loginUnavailable')}</p>` : ''}
      <a class="customer-back-public" href="/">Cashly</a>
    </section>
  </main>`
}

function renderDashboard(locale: PublicLocale, data: CustomerDashboardResponse): string {
  return `${pageHeading(appText(locale, 'balance'), appText(locale, 'cashbackIntro'))}
    ${renderBalanceQuad(locale, data, false)}
    <section class="customer-action-grid">
      <a class="customer-action customer-neon-card" href="/app/orders">${icon('orders')}<span><strong>${appText(locale, 'myOrders')}</strong><small>${data.counts.trackedOrderCount}</small></span><b>${appText(locale, 'view')}</b></a>
      <a class="customer-action customer-neon-card" href="/app/cashback">${icon('cashback')}<span><strong>${appText(locale, 'myCashback')}</strong><small dir="ltr">${formatCustomerUsd(data.balance.availableUsd)}</small></span><b>${appText(locale, 'view')}</b></a>
      <a class="customer-action customer-neon-card" href="/app/withdrawals">${icon('withdrawals')}<span><strong>${appText(locale, 'myWithdrawals')}</strong><small>${data.counts.withdrawalCount}</small></span><b>${appText(locale, 'view')}</b></a>
      <a class="customer-action customer-action--shop customer-neon-card" href="/app/shop">${icon('shop')}<span><strong>${appText(locale, 'shop')}</strong><small>${appText(locale, 'shopIntro')}</small></span></a>
    </section>`
}

function shopPopup(locale: PublicLocale): string {
  return `<div class="customer-shop-dialog-backdrop" data-shop-popup hidden><section class="customer-shop-popup customer-neon-card" data-shop-dialog role="dialog" aria-modal="true" aria-labelledby="customer-shop-popup-title" tabindex="-1"><button class="customer-shop-popup-close" type="button" data-shop-popup-close aria-label="${appText(locale, 'closePopup')}">×</button><h2 id="customer-shop-popup-title">${appText(locale, 'popupTitle')}</h2><div class="customer-shop-offers" data-shop-result></div><a class="customer-button customer-order-shortcut customer-order-shortcut--neon" href="/app/orders/add/">${appText(locale, 'alreadyPurchasedAddOrder')}</a></section></div>`
}

function orderStatus(locale: PublicLocale, status: CustomerOrderStatus): string {
  return appText(locale, `status_${status}` as CustomerAppTextKey)
}

function milestoneFromLegacyStatus(status: CustomerOrderStatus): CustomerOrderMilestone {
  if (status === 'mixed') return { type: 'mixed' }
  if (status === 'not_eligible') return { type: 'exception', reason: 'not_eligible' }
  const step = status === 'awaiting_order' ? 1 : status === 'waiting_for_funding' ? 4
    : status === 'available' ? 5 : status === 'withdrawal_in_progress' ? 6 : status === 'paid' ? 7 : 2
  return { type: 'step', step }
}

function milestoneText(locale: PublicLocale, milestone: CustomerOrderMilestone): { title: string; description: string; className: string } {
  if (milestone.type === 'mixed') return { title: appText(locale, 'status_mixed'), description: appText(locale, 'milestone_mixed_description'), className: 'is-mixed' }
  if (milestone.type === 'exception') {
    const key = milestone.reason === 'verification_expired' ? 'verification_expired'
      : milestone.reason === 'reversed' ? 'cashback_reversed' : 'status_not_eligible'
    const descriptionKey = milestone.reason === 'not_eligible' ? 'milestone_not_eligible_description' : `${key}_description`
    return { title: appText(locale, key), description: appText(locale, descriptionKey as CustomerAppTextKey), className: `is-exception is-${milestone.reason}` }
  }
  const step = milestone.step
  return { title: appText(locale, `milestone_${step}` as CustomerAppTextKey), description: appText(locale, `milestone_${step}_description` as CustomerAppTextKey), className: `is-step-${step}` }
}

function renderMilestone(locale: PublicLocale, milestone: CustomerOrderMilestone): string {
  const text = milestoneText(locale, milestone)
  if (milestone.type !== 'step') return `<div class="customer-order-milestone ${text.className}"><span class="customer-status customer-status-${milestone.type === 'exception' ? milestone.reason : 'mixed'}">${escapeHtml(text.title)}</span><p>${escapeHtml(text.description)}</p></div>`
  const step = milestone.step
  const segments = Array.from({ length: 7 }, (_, index) => `<span class="customer-order-progress-segment${index < step ? ' is-complete' : ''}" aria-hidden="true"></span>`).join('')
  return `<section class="customer-order-milestone ${text.className}" aria-label="${escapeHtml(appText(locale, 'milestone_accessible').replace('{step}', String(step)).replace('{title}', text.title))}"><div class="customer-order-milestone-heading"><span class="customer-order-step-count">${escapeHtml(appText(locale, 'milestone_step_of').replace('{step}', String(step)))}</span><strong>${escapeHtml(text.title)}</strong></div><div class="customer-order-progress" aria-hidden="true">${segments}</div><p>${escapeHtml(text.description)}</p></section>`
}

function orderMilestone(order: CustomerOrderResponseItem): CustomerOrderMilestone {
  return order.milestone ?? milestoneFromLegacyStatus(order.status)
}

function parentMoney(locale: PublicLocale, amount: string | undefined, hasUnconfirmedAmount = false): string {
  if (amount) return `<strong class="customer-order-money" dir="ltr">${formatCustomerUsd(amount)}</strong>`
  return hasUnconfirmedAmount
    ? `<span class="customer-order-unconfirmed">${appText(locale, 'amountNotConfirmed')}</span>`
    : '<span class="customer-order-none" aria-label="—">—</span>'
}

function renderOrderItems(locale: PublicLocale, order: CustomerOrderResponseItem): string {
  if (order.items.length === 0) return `<p class="customer-order-awaiting">${appText(locale, 'noCashbackItems')}</p>`
  return `<ol class="customer-order-items">${order.items.map((item, index) => `<li><span class="customer-order-item-name">${appText(locale, 'cashbackItem')} ${index + 1}</span>${item.estimatedAmountUsd ? `<span class="customer-order-item-estimate" dir="ltr">${formatCustomerUsd(item.estimatedAmountUsd)} <small>${appText(locale, 'estimated')}</small></span>` : parentMoney(locale, item.amountUsd, item.status === 'tracking')}<div class="customer-order-item-stage">${renderMilestone(locale, item.milestone ?? milestoneFromLegacyStatus(item.status))}</div></li>`).join('')}</ol>`
}

function renderEstimatedCashbackNotice(locale: PublicLocale): string {
  return `<aside class="customer-order-estimate" role="note"><div><span aria-hidden="true">✦</span><h2>${appText(locale, 'estimatedCashbackTitle')}</h2></div><p>${appText(locale, 'estimatedCashbackBody')}</p></aside>`
}

function renderOrder(locale: PublicLocale, order: CustomerOrderResponseItem, index: number, expanded = false): string {
  const detailsId = `customer-order-details-${index}`
  const hasUnconfirmedPending = order.items.some((item) => item.status === 'tracking' && !item.amountUsd && !item.estimatedAmountUsd)
  return `<div class="customer-order-group customer-neon-card" role="rowgroup">
    <div class="customer-order-row" role="row">
      <div class="customer-order-cell customer-order-id" role="cell" data-label="${appText(locale, 'orderId')}"><b dir="ltr">${escapeHtml(order.reference)}</b></div>
      <div class="customer-order-cell" role="cell" data-label="${appText(locale, 'estimatedEarning')}">${parentMoney(locale, order.summary.estimatedUsd)}</div>
      <div class="customer-order-cell" role="cell" data-label="${appText(locale, 'availableCashback')}">${parentMoney(locale, order.summary.availableUsd)}</div>
      <div class="customer-order-cell" role="cell" data-label="${appText(locale, 'pendingCashback')}">${parentMoney(locale, order.summary.confirmedPendingUsd, hasUnconfirmedPending)}</div>
      <div class="customer-order-cell customer-order-stage-cell" role="cell" data-label="${appText(locale, 'status')}">${renderMilestone(locale, orderMilestone(order))}</div>
      <div class="customer-order-cell customer-order-date" role="cell" data-label="${appText(locale, 'orderDate')}">${escapeHtml(order.date)}</div>
      <div class="customer-order-cell customer-order-action" role="cell" data-label="${appText(locale, 'details')}"><button class="customer-order-toggle" type="button" data-order-toggle aria-expanded="${expanded}" aria-controls="${detailsId}"><span data-order-toggle-label>${appText(locale, expanded ? 'hideDetails' : 'viewDetails')}</span><span aria-hidden="true">⌄</span></button></div>
    </div>
    <div class="customer-order-details" id="${detailsId}" data-order-details${expanded ? '' : ' hidden'}>
      <h2>${appText(locale, 'cashbackItemsTitle')}</h2>
      ${renderMilestone(locale, orderMilestone(order))}
      ${renderOrderItems(locale, order)}
    </div>
  </div>`
}

function renderOrdersTable(locale: PublicLocale, orders: CustomerOrderResponseItem[], expandFirst = false): string {
  return `${renderEstimatedCashbackNotice(locale)}<div class="customer-orders-table" role="table" aria-label="${appText(locale, 'ordersTitle')}">
    <div class="customer-orders-header" role="row">
      <span role="columnheader">${appText(locale, 'orderId')}</span>
      <span role="columnheader">${appText(locale, 'estimatedEarning')}</span>
      <span role="columnheader">${appText(locale, 'availableCashback')}</span>
      <span role="columnheader">${appText(locale, 'pendingCashback')}</span>
      <span role="columnheader">${appText(locale, 'status')}</span>
      <span role="columnheader">${appText(locale, 'orderDate')}</span>
      <span role="columnheader">${appText(locale, 'details')}</span>
    </div>
    ${orders.map((order, index) => renderOrder(locale, order, index, expandFirst && index === 0)).join('')}
  </div>`
}

function renderOrders(locale: PublicLocale, data: CustomerOrdersResponse): string {
  const body = data.items.length
    ? renderOrdersTable(locale, data.items)
    : `<div class="customer-empty customer-neon-card">${icon('orders')}<h2>${appText(locale, 'emptyOrders')}</h2><a class="customer-button customer-button--primary" href="/app/shop">${appText(locale, 'shop')}</a></div>`
  const pagination = data.totalPages > 1 ? `<nav class="customer-pagination" aria-label="${appText(locale, 'orders')}"><a class="customer-button customer-button--ghost${data.page <= 1 ? ' is-disabled' : ''}" href="/app/orders?page=${data.page - 1}"${data.page <= 1 ? ' aria-disabled="true"' : ''}>${appText(locale, 'previous')}</a><span>${appText(locale, 'page')} ${data.page} ${appText(locale, 'of')} ${data.totalPages}</span><a class="customer-button customer-button--ghost${data.page >= data.totalPages ? ' is-disabled' : ''}" href="/app/orders?page=${data.page + 1}"${data.page >= data.totalPages ? ' aria-disabled="true"' : ''}>${appText(locale, 'next')}</a></nav>` : ''
  return `${pageHeading(appText(locale, 'ordersTitle'), appText(locale, 'ordersIntro'))}${body}${pagination}`
}

function renderOrderDetail(locale: PublicLocale, data: CustomerOrderResponseItem): string {
  return `${pageHeading(appText(locale, 'orderDetails'), appText(locale, 'ordersIntro'))}<a class="customer-button customer-button--ghost customer-back" href="/app/orders">${appText(locale, 'backOrders')}</a>${renderOrdersTable(locale, [{ ...data, detailReference: undefined }], true)}`
}

function renderShop(locale: PublicLocale): string {
  return `${pageHeading(appText(locale, 'shopPage'), appText(locale, 'shopIntro'))}<section class="customer-shop-flow"><div class="customer-form-card customer-neon-card customer-shop-generator"><form data-shop-form aria-busy="false"><label>${appText(locale, 'productLink')}<input name="productUrl" type="url" inputmode="url" required maxlength="2048" autocomplete="off" placeholder="https://www.aliexpress.com/item/…"></label><button class="customer-button customer-button--orange customer-shop-submit" type="submit" data-shop-submit><span class="customer-button-spinner" aria-hidden="true"></span>${icon('shop')}<span data-shop-submit-label>${appText(locale, 'createOffers')}</span></button></form><aside class="customer-eligibility-notice" role="note"><h2><span aria-hidden="true">ℹ️</span>${appText(locale, 'eligibilityNoticeTitle')}</h2><p>${appText(locale, 'eligibilityNoticeBody')}</p></aside><aside class="customer-tracking-warning" role="note"><h2>${appText(locale, 'trackingWarningTitle')}</h2><p>${appText(locale, 'trackingWarningOne')}</p><p>${appText(locale, 'trackingWarningTwo')}</p><p>${appText(locale, 'trackingWarningThree')}</p></aside></div><div class="customer-result customer-shop-feedback" data-shop-feedback aria-live="polite"></div><div class="customer-shop-dialog-backdrop" data-shop-popup hidden><section class="customer-shop-popup customer-neon-card" data-shop-dialog role="dialog" aria-modal="true" aria-labelledby="customer-shop-popup-title" tabindex="-1"><button class="customer-shop-popup-close" type="button" data-shop-popup-close aria-label="${appText(locale, 'closePopup')}">×</button><h2 id="customer-shop-popup-title">${appText(locale, 'popupTitle')}</h2><div class="customer-shop-offers" data-shop-result></div><a class="customer-button customer-order-shortcut customer-order-shortcut--neon" href="/app/orders/add/">${appText(locale, 'alreadyPurchasedAddOrder')}</a></section></div></section>`
}

function renderAddOrder(locale: PublicLocale): string {
  return `${pageHeading(appText(locale, 'addOrderTitle'), appText(locale, 'addOrderIntro'))}<section class="customer-form-card customer-neon-card"><form data-order-claim-form><label>${appText(locale, 'orderIdLabel')}<input name="orderId" type="text" inputmode="numeric" pattern="[0-9]{10,30}" minlength="10" maxlength="30" required autocomplete="off"></label><button class="customer-button customer-button--orange" type="submit">${appText(locale, 'addOrderAction')}</button></form><div class="customer-result" data-order-claim-result aria-live="polite"></div></section>`
}

function renderCashback(locale: PublicLocale, data: CustomerCashbackResponse): string {
  const balance = data.balance
  return `${pageHeading(appText(locale, 'cashbackTitle'), appText(locale, 'cashbackIntro'))}<section class="customer-metrics customer-metrics--four">${metricCard(appText(locale, 'available'), balance.availableUsd, 'green', 'cashback')}${metricCard(appText(locale, 'processing'), balance.processingUsd, 'blue', 'cashback')}${metricCard(appText(locale, 'total'), balance.totalUsd, 'violet', 'cashback')}${metricCard(appText(locale, 'paid'), balance.paidUsd, 'gold', 'withdrawals')}</section><section class="customer-balance-details customer-neon-card"><div><span>${appText(locale, 'minimum')}</span><strong dir="ltr">${formatCustomerUsd(balance.minimumWithdrawalUsd)}</strong></div><p class="customer-readiness ${balance.canRequestWithdrawal ? 'is-ready' : ''}">${balance.canRequestWithdrawal ? appText(locale, 'ready') : appText(locale, 'notReady')}</p>${balance.excludedNonUsdItemCount ? `<p>${appText(locale, 'excluded')}: ${balance.excludedNonUsdItemCount}</p>` : ''}</section>`
}

function withdrawalStatus(locale: PublicLocale, status: CustomerWithdrawalStatus): string {
  return appText(locale, `withdrawal_${status}` as CustomerAppTextKey)
}

function renderDestinationFields(fields: CustomerWithdrawalField[], attribute: 'data-destination' | 'data-replacement-destination'): string {
  return [...fields].sort((a, b) => a.order - b.order).map(field =>
    `<label>${escapeHtml(field.label)}${field.required ? ' *' : ''}${field.inputType === 'select'
      ? `<select ${attribute}="${escapeHtml(field.key)}" data-required="${field.required}"${field.required ? ' required' : ''}><option value="">${escapeHtml(field.help)}</option>${(field.options ?? []).map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('')}</select>`
      : `<input ${attribute}="${escapeHtml(field.key)}" type="${field.inputType}"${field.inputType === 'number' ? ' inputmode="decimal"' : ` maxlength="${field.maxLength}"`} placeholder="${escapeHtml(field.help)}" autocomplete="off" data-required="${field.required}"${field.required ? ' required' : ''}>`}</label>`
  ).join('')
}

function renderWithdrawals(locale: PublicLocale, data: CustomerWithdrawalsResponse): string {
  const body = data.items.length ? `<div class="customer-withdrawal-list">${data.items.map((item) => `<article class="customer-withdrawal customer-neon-card"><div>${icon('withdrawals')}<strong dir="ltr">${formatCustomerUsd(item.amountUsd)}</strong></div><dl><div><dt>${appText(locale, 'status')}</dt><dd class="customer-status customer-status-${item.status}">${withdrawalStatus(locale, item.status)}</dd></div><div><dt>${appText(locale, 'method')}</dt><dd>${appText(locale, `method_${item.method}` as CustomerAppTextKey)}${item.methodContext ? ` · ${escapeHtml(item.methodContext)}` : ''}</dd></div><div><dt>${appText(locale, 'requestedDate')}</dt><dd>${escapeHtml(item.requestedDate)}</dd></div></dl></article>`).join('')}</div>` : `<div class="customer-empty customer-neon-card">${icon('withdrawals')}<h2>${appText(locale, 'emptyWithdrawals')}</h2></div>`
  const options = data.options
  let flexyNoticeRendered = false
  const methodCards = options?.methods.map((method) => {
    const flexyNotice = method.destinationType === 'mobile_topup' && !flexyNoticeRendered
      ? (flexyNoticeRendered = true, `<aside class="customer-flexy-rate-notice" role="note"><h3><span aria-hidden="true">⇄</span>${appText(locale, 'flexyRateNoticeTitle')}</h3><p>${appText(locale, 'flexyRateNoticeBody')}</p></aside>`)
      : ''
    return `<fieldset class="customer-method customer-neon-card" data-method-card><label class="customer-method-toggle"><input type="checkbox" data-method-enabled value="${method.id}"><strong>${escapeHtml(method.displayName)}</strong><small>${escapeHtml(method.customerInstructions)}</small></label><label>${appText(locale, 'allocationAmount')}<input data-allocation-amount inputmode="decimal" autocomplete="off" placeholder="0.00"></label>${renderDestinationFields(method.fields, 'data-destination')}<input type="hidden" data-destination-type value="${method.destinationType}">${method.destinationType === 'manual_payout' ? `<input type="hidden" data-presentation-revision value="${method.presentationRevision ?? 0}">` : ''}${flexyNotice}</fieldset>`
  }).join('') ?? ''
  const form = options ? `<section class="customer-withdraw-box customer-neon-card"><div><h2>${appText(locale, 'requestWithdrawal')}</h2><p>${appText(locale, 'withdrawalFormIntro')}</p><strong dir="ltr">${formatCustomerUsd(options.availableUsd)}</strong><small>${appText(locale, 'minimum')}: <b dir="ltr">${formatCustomerUsd(options.minimumUsd)}</b></small></div>${options.methods.length ? `<form data-withdraw-form data-expected="${escapeHtml(options.availableUsd)}">${methodCards}<p class="customer-financial-notice">${appText(locale, 'fullBalanceNotice')}</p><button class="customer-button customer-button--orange" type="submit"${options.canRequest ? '' : ' disabled'}>${appText(locale, 'reviewWithdrawal')}</button></form>` : `<p>${appText(locale, 'noMethods')}</p>`}<div data-withdraw-result aria-live="polite"></div></section>` : ''
  const replacementMethods = data.replacements?.methods ?? []
  const replacements = data.replacements?.requests.map((request) => {
    const methods = replacementMethods.map((method, index) => `<fieldset class="customer-method customer-neon-card" data-replacement-method-card><label class="customer-method-toggle"><input type="radio" name="replacement-method-${escapeHtml(request.reference)}" data-replacement-method value="${method.id}"${index === 0 ? ' checked' : ''}><strong>${escapeHtml(method.displayName)}</strong><small>${escapeHtml(method.customerInstructions)}</small></label>${renderDestinationFields(method.fields, 'data-replacement-destination')}<input type="hidden" data-replacement-destination-type value="${method.destinationType}"></fieldset>`).join('')
    return `<article class="customer-withdraw-box customer-neon-card"><div><h2>${appText(locale, 'replacementTitle')}</h2><p>${appText(locale, 'replacementIntro')}</p>${request.maskedDestination ? `<p><span>${appText(locale, 'replacementPrevious')}</span><br><b>${escapeHtml(request.previousMethodName ?? '')} · <span dir="ltr">${escapeHtml(request.maskedDestination)}</span></b></p>` : ''}<span>${appText(locale, 'replacementAmount')}</span><strong dir="ltr">${formatCustomerUsd(request.amountUsd)}</strong><small>${appText(locale, 'replacementExpiry')}: ${escapeHtml(new Date(request.expiresAt).toLocaleString(locale))}</small></div>${replacementMethods.length ? `<form data-replacement-form data-reference="${escapeHtml(request.reference)}" data-amount="${escapeHtml(request.amountUsd)}"><p>${appText(locale, 'replacementMethod')}</p>${methods}<button class="customer-button customer-button--orange" type="submit">${appText(locale, 'replacementConfirm')}</button></form>` : `<p>${appText(locale, 'noMethods')}</p>`}<div data-replacement-result aria-live="polite"></div></article>`
  }).join('') ?? ''
  return `${pageHeading(appText(locale, 'withdrawalsTitle'), appText(locale, 'withdrawalsIntro'))}${replacements}${form}${body}`
}

function renderAccountBase(locale: PublicLocale, data: CustomerAccountResponse): string {
  const countryOptions = destinationOptions(locale, data.destination.code)
  return `${pageHeading(appText(locale, 'accountTitle'), appText(locale, 'accountIntro'))}<section class="customer-account-grid"><article class="customer-neon-card customer-account-country"><span>🌍</span><h2>${appText(locale, data.destination.confirmed ? 'destination' : 'destinationChoose')}</h2><p>${appText(locale, 'destinationNote')}</p><form data-country-form><select name="countryCode" aria-label="${appText(locale, 'destinationChoose')}">${countryOptions}</select><button class="customer-button customer-button--orange" type="submit">${appText(locale, 'destinationSave')}</button></form><div data-country-result aria-live="polite"></div></article><article class="customer-neon-card customer-account-stat">${icon('orders')}<span>${appText(locale, 'orderCount')}</span><strong>${data.counts.trackedOrderCount}</strong></article><article class="customer-neon-card customer-account-stat">${icon('withdrawals')}<span>${appText(locale, 'withdrawalCount')}</span><strong>${data.counts.withdrawalCount}</strong></article><article class="customer-neon-card customer-account-privacy"><span>🛡️</span><p>${appText(locale, 'noPrivateData')}</p></article></section>`
}

function destinationOptions(locale: PublicLocale, selectedCode: string): string {
  return DESTINATION_COUNTRIES.map((country) => `<option value="${country.code}"${country.code === selectedCode ? ' selected' : ''}${country.enabled && country.providerVerified ? '' : ' disabled'}>${destinationCountryFlag(country.code)} ${escapeHtml(destinationCountryName(country.code, locale))}${country.enabled && country.providerVerified ? '' : ` · ${escapeHtml(appText(locale, 'destinationUnavailable'))}`}</option>`).join('')
}

export function renderCountryOnboarding(locale: PublicLocale, selectedCode = 'DZ'): string {
  return `<main class="customer-login country-onboarding" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><section class="country-onboarding-card customer-neon-card"><img class="customer-login-logo" src="/assets/cashly-neon-logo.webp" alt="Cashly" width="180" height="74"><span class="country-onboarding-icon" aria-hidden="true">🌍</span><h1>${appText(locale, 'countryOnboardingTitle')}</h1><p>${appText(locale, 'countryOnboardingDescription')}</p><form data-country-onboarding-form><label><span>${appText(locale, 'countryOnboardingTitle')}</span><select name="countryCode" aria-label="${appText(locale, 'countryOnboardingTitle')}">${destinationOptions(locale, selectedCode)}</select></label><button class="customer-button customer-button--orange" type="submit">${appText(locale, 'countryOnboardingAction')}</button></form><div data-country-result role="status" aria-live="polite"></div></section></main>`
}

function renderAccount(locale: PublicLocale, data: CustomerAccountResponse): string {
  const methods = data.signInMethods ?? { telegram: true, google: false }
  const provider = (name: 'telegram' | 'google', connected: boolean) => `<div class="customer-provider-row">${icon(name)}<strong>${name === 'telegram' ? 'Telegram' : 'Google'}</strong><span>${appText(locale, connected ? 'connected' : 'connect')}</span>${connected ? '' : `<a class="customer-button customer-button--ghost" href="/auth/${name}/start?intent=connect">${appText(locale, 'connect')}</a>`}</div>`
  const methodsCard = `<article class="customer-neon-card customer-sign-in-methods"><h2>${appText(locale, 'signInMethods')}</h2><p>${appText(locale, 'sameAccountMethods')}</p>${provider('google', methods.google)}${provider('telegram', methods.telegram)}</article>`
  return renderAccountBase(locale, data).replace('<section class="customer-account-grid">', `<section class="customer-account-grid">${methodsCard}`)
}

function renderSupport(locale: PublicLocale): string {
  return `<section class="customer-form-card customer-neon-card"><h1>${appText(locale, 'support')}</h1><a class="customer-button customer-button--primary" href="${publicSiteConfig.links.bot}" target="_blank" rel="noopener noreferrer">${icon('telegram')}${appText(locale, 'support')}</a></section>`
}

function renderNotifications(locale: PublicLocale, data: CustomerNotificationInboxResponse): string {
  const items = data.items.length ? `<div class="customer-notification-list">${data.items.map((item) => `<article class="customer-notification customer-neon-card customer-notification--${escapeHtml(item.eventType)}${item.unread?' is-unread':''}" data-customer-notification="${item.id}">${icon('notifications')}<div><h2>${item.unread?`<span class="customer-unread-dot" aria-hidden="true"></span><span class="sr-only">${unreadWords[locale].item}: </span>`:''}${escapeHtml(item.title)}</h2><p>${escapeHtml(item.body).replace(/\n/g, '<br>')}</p><time datetime="${escapeHtml(item.createdAt)}">${escapeHtml(new Date(item.createdAt).toLocaleString(locale))}</time></div><a class="customer-button customer-button--ghost" href="${escapeHtml(item.ctaPath)}" data-customer-notification-open="${item.id}" data-unread="${item.unread?'true':'false'}">${appText(locale, 'view')}</a></article>`).join('')}</div>` : `<div class="customer-empty customer-neon-card">${icon('notifications')}<h2>${appText(locale, 'emptyNotifications')}</h2></div>`
  const pagination = data.totalPages > 1 ? `<nav class="customer-pagination" aria-label="${appText(locale, 'notifications')}"><a class="customer-button customer-button--ghost${data.page <= 1 ? ' is-disabled' : ''}" href="/app/notifications?page=${data.page - 1}"${data.page <= 1 ? ' aria-disabled="true"' : ''}>${appText(locale, 'previous')}</a><span>${appText(locale, 'page')} ${data.page} ${appText(locale, 'of')} ${data.totalPages}</span><a class="customer-button customer-button--ghost${data.page >= data.totalPages ? ' is-disabled' : ''}" href="/app/notifications?page=${data.page + 1}"${data.page >= data.totalPages ? ' aria-disabled="true"' : ''}>${appText(locale, 'next')}</a></nav>` : ''
  return `${pageHeading(appText(locale, 'notificationsTitle'), appText(locale, 'notificationsIntro'))}${items}${pagination}`
}

function renderError(locale: PublicLocale, route: CustomerAppRoute, message: CustomerAppTextKey = 'loadError'): string {
  return shell(locale, route, `<div class="customer-error customer-neon-card" role="alert"><h1>${appText(locale, message)}</h1><button class="customer-button customer-button--primary" type="button" data-customer-retry>${appText(locale, 'retry')}</button></div>`)
}

function zeroBalance() {
  return { availableUsd: '0', processingUsd: '0', totalUsd: '0', paidUsd: '0', minimumWithdrawalUsd: '5.00', canRequestWithdrawal: false, remainingToMinimumUsd: '5.00', excludedNonUsdItemCount: 0 }
}

function previewData(route: CustomerAppRoute, locale: PublicLocale, mode: string | null = null) {
  if (route === '/app') return { promotion: { generatedAt: new Date(0).toISOString(), campaign: null }, dashboard: { locale, balance: zeroBalance(), estimatedEarningsUsd: '0', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, destination: { code: 'DZ', confirmed: true } } }
  if (route === '/app/deals') return { generatedAt: new Date(0).toISOString(), campaign: null }
  if (route === '/app/balance') return { locale, balance: zeroBalance(), estimatedEarningsUsd: '0', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, destination: { code: 'DZ', confirmed: true } }
  if (route === '/app/orders') return { items: [], page: 1, totalPages: 1, total: 0 }
  if (route === '/app/cashback') return { locale, balance: zeroBalance() }
  if (route === '/app/shop') return {}
  if (route === '/app/orders/add') return {}
  if (route === '/app/withdrawals' && mode === 'replacement') return {
    locale,
    items: [{ amountUsd: '18.40', status: 'processing', method: 'split', methodContext: 'USDT · ••••7K9Q', requestedDate: '2026-10-04' }],
    replacements: {
      requests: [{ reference: '123e4567-e89b-42d3-a456-426614174000', amountUsd: '8.40', status: 'pending_customer', expiresAt: '2026-10-06T18:00:00Z', previousMethodName: 'USDT', maskedDestination: '••••7K9Q' }],
      methods: [
        { id: 1, code: 'usdt_wallet', displayName: 'USDT', payoutCurrency: 'USDT', destinationType: 'usdt_wallet' },
        { id: 2, code: 'mobile_topup', displayName: locale === 'ar' ? 'تعبئة الهاتف' : locale === 'fr' ? 'Recharge mobile' : 'Mobile top-up', payoutCurrency: 'DZD', destinationType: 'mobile_topup' },
      ],
    },
  }
  if (route === '/app/withdrawals') return { locale, items: [], options: { availableUsd: '0', minimumUsd: '5.00', canRequest: false, remainingUsd: '5.00', methods: [] }, replacements: { requests: [], methods: [] } }
  if (route === '/app/support') return { items: [] }
  if (route === '/app/notifications') return { items: [], page: 1, totalPages: 1, total: 0 }
  if (route.startsWith('/app/support/')) return { ticket: { reference: route.split('/').at(-1)!, category: 'order', status: 'waiting_staff', createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() }, messages: [] }
  if (route.startsWith('/app/orders/')) return { merchant: 'AliExpress', reference: '••••0000', date: '—', status: 'processing', items: [], summary: {} }
  return { locale, counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance(), destination: { code: 'DZ', confirmed: true } }
}

function contentFor(route: CustomerAppRoute, locale: PublicLocale, data: unknown): string {
  if (route === '/app') return renderCustomerHome(locale, data as CustomerHomeData)
  if (route === '/app/deals') return renderDealsPage(locale, data as HomePromotionsResponse)
  if (route === '/app/balance') return renderDashboard(locale, data as CustomerDashboardResponse)
  if (route === '/app/shop') return renderShop(locale)
  if (route === '/app/orders/add') return renderAddOrder(locale)
  if (route === '/app/orders') return renderOrders(locale, data as CustomerOrdersResponse)
  if (route.startsWith('/app/orders/')) return renderOrderDetail(locale, data as CustomerOrderResponseItem)
  if (route === '/app/cashback') return renderCashback(locale, data as CustomerCashbackResponse)
  if (route === '/app/withdrawals') return renderWithdrawals(locale, data as CustomerWithdrawalsResponse)
  if (route === '/app/support') return renderSupport(locale)
  if (route === '/app/notifications') return renderNotifications(locale, data as CustomerNotificationInboxResponse)
  if (route.startsWith('/app/support/')) return renderSupport(locale)
  return renderAccount(locale, data as CustomerAccountResponse)
}

export function renderCustomerAppPage(
  route: CustomerAppRoute,
  locale: PublicLocale,
  data: unknown,
  preview = false,
  unreadCount=0,
): string {
  return shell(locale, route, contentFor(route, locale, data), preview,unreadCount)
}

export function customerAppEndpointFor(route: CustomerAppRoute, search = ''): string {
  if (route === '/app') return '/api/customer/home-promotions'
  if (route === '/app/deals') return '/api/customer/deals'
  if (route === '/app/balance') return '/api/customer/dashboard'
  if (route === '/app/shop' || route === '/app/orders/add') return '/api/me'
  if (route.startsWith('/app/orders/')) return `/api/customer/orders/${encodeURIComponent(route.slice('/app/orders/'.length))}`
  if (route === '/app/support' || route.startsWith('/app/support/')) return '/api/me'
  const page = route === '/app/orders' || route === '/app/notifications' ? new URLSearchParams(search).get('page') : null
  return `/api/customer/${route.slice('/app/'.length)}${page ? `?page=${encodeURIComponent(page)}` : ''}`
}

function csrfCookie(): string | null {
  for (const item of document.cookie.split(';')) {
    const [name, ...value] = item.trim().split('=')
    if (name === '__Host-cashly_csrf') return value.join('=') || null
  }
  return null
}

function pendingCsrfCookie(): string | null {
  for (const item of document.cookie.split(';')) {
    const [name, ...value] = item.trim().split('=')
    if (name === '__Host-cashly_pending_csrf') return value.join('=') || null
  }
  return null
}

export function renderIdentityDecision(locale: PublicLocale, conflict = false, blocked = false): string {
  if (blocked) {
    const message = { ar: 'هذا الحساب محظور حالياً. تواصل مع الدعم.', en: 'This account is currently blocked. Please contact support.', fr: 'Ce compte est actuellement bloqué. Contactez l’assistance.' }[locale]
    return `<main class="customer-login identity-decision" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><section class="customer-login-card customer-neon-card identity-conflict" role="alert"><img class="customer-login-logo" src="/assets/cashly-neon-logo.webp" alt="Cashly"><h1>${message}</h1><a class="customer-button customer-button--primary" href="/support">${appText(locale, 'support')}</a></section></main>`
  }
  if (conflict) return `<main class="customer-login identity-decision" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><section class="customer-login-card customer-neon-card identity-conflict" role="alert"><img class="customer-login-logo" src="/assets/cashly-neon-logo.webp" alt="Cashly"><h1>${appText(locale, 'identityConflict')}</h1><a class="customer-button customer-button--primary" href="/support">${appText(locale, 'support')}</a></section></main>`
  return `<main class="customer-login identity-decision" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><span class="customer-loader" role="status" aria-label="${appText(locale, 'loading')}"></span></main>`
}

export async function navigateAfterIdentityDecision(
  response: Pick<Response, 'ok'>,
  data: { location?: unknown; accountCreated?: unknown } | null,
  origin: string,
  navigate: (location: string) => void,
  onNewAccount: () => Promise<void>,
): Promise<boolean> {
  if (!response.ok || typeof data?.location !== 'string') return false
  let destination: URL
  try { destination = new URL(data.location, origin) } catch { return false }
  if (destination.origin !== origin) return false
  if (data.accountCreated === true) {
    try { await onNewAccount() } catch { /* Analytics must never block a completed registration. */ }
  }
  navigate(destination.href)
  return true
}

export async function initializeIdentityDecision(root: HTMLElement): Promise<void> {
  if (location.pathname.startsWith('/auth/identity/blocked')) {
    root.innerHTML = renderIdentityDecision(normalizePublicLocale(new URLSearchParams(location.search).get('locale')), false, true)
    return
  }
  customerRequests.clear()
  const query = new URLSearchParams(location.search)
  const preview = import.meta.env.DEV ? query.get('cashly_preview') : null
  let locale = normalizePublicLocale(query.get('locale'))
  let conflict = preview === 'identity-conflict' || location.pathname.endsWith('/conflict')
  if (!preview && !conflict) {
    try {
      const response = await fetch('/auth/identity/pending', { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) { conflict = true } else {
        const data = await response.json() as { locale?: string }
        locale = normalizePublicLocale(data.locale)
      }
    } catch { conflict = true }
  }
  document.documentElement.lang = locale; document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
  root.innerHTML = renderIdentityDecision(locale, conflict)
  if (preview || conflict) return
  const csrf = pendingCsrfCookie()
  if (!csrf) { root.innerHTML = renderIdentityDecision(locale, true); return }
  try {
    const response = await fetch('/auth/identity/decision', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ action: 'create_new' }) })
    if (response.redirected) { location.assign(response.url); return }
    const data = await response.json().catch(() => null) as { location?: unknown; accountCreated?: unknown } | null
    if (await navigateAfterIdentityDecision(response, data, location.origin, (target) => location.assign(target), trackMetaCompleteRegistration)) return
    root.innerHTML = renderIdentityDecision(locale, true)
  } catch {
    root.innerHTML = renderIdentityDecision(locale, true)
  }
}

async function postCustomerJson(path: string, body: object): Promise<Response> {
  const csrf = csrfCookie()
  if (!csrf) {
    customerRequests.clear()
    return new Response(null, { status: 401 })
  }
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify(body),
  })
  if (response.status === 401 || response.status === 403) customerRequests.clear()
  if (response.ok) customerRequests.mutationSucceeded(path)
  return response
}

type CustomerShopOffer = { key: string; label: string; url: string }
type ShopRequest = (path: string, body: object) => Promise<Response>

export function renderShopOffers(locale: PublicLocale, offers: CustomerShopOffer[]): string {
  return offers.map((offer, index) => {
    try {
      const url = new URL(offer.url)
      if (url.protocol !== 'https:' || !(url.hostname === 'aliexpress.com' || url.hostname.endsWith('.aliexpress.com'))) return ''
      const safeUrl = escapeHtml(url.href)
      return `<article class="customer-shop-offer"><strong>${escapeHtml(offer.label || `${appText(locale, 'popupTitle')} ${index + 1}`)}</strong><p dir="ltr">${safeUrl}</p><div class="customer-shop-offer-actions"><button class="customer-button customer-button--ghost" type="button" data-copy-shop-url="${safeUrl}">${appText(locale, 'copyOffer')}</button><a class="customer-button customer-button--primary" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${appText(locale, 'openOffer')}</a></div></article>`
    } catch { return '' }
  }).join('')
}

async function actionFailureText(locale: PublicLocale, response: Response, fallback: Parameters<typeof appText>[1] = 'actionError'): Promise<string> {
  if (response.status === 429) return appText(locale, 'rateLimited')
  if (response.status === 503) {
    const data = await response.clone().json().catch(() => null) as { error?: string } | null
    if (data?.error === 'feature_temporarily_unavailable') return featureUnavailableText(locale)
  }
  return appText(locale, fallback)
}

export function closeShopResultPopup(popup: HTMLElement, returnFocus?: Pick<HTMLElement, 'focus'>): void {
  popup.hidden = true
  if (typeof document !== 'undefined') document.body.classList.remove('customer-dialog-open')
  returnFocus?.focus()
}

export async function submitCustomerShopLink(input: {
  form: HTMLFormElement
  submit: HTMLButtonElement
  label: HTMLElement
  result: HTMLElement
  feedback: HTMLElement
  popup?: HTMLElement
  dialog?: HTMLElement
  productUrl: FormDataEntryValue | null
  locale: PublicLocale
  request?: ShopRequest
  onGenerated?: () => void
}): Promise<boolean> {
  const { form, submit, label, result, feedback, popup, dialog, productUrl, locale, request = postCustomerJson,
    onGenerated = () => trackMetaCashlyFunnelEvent('CashbackLinkGenerated') } = input
  if (form.dataset.submitting === 'true') return false
  form.dataset.submitting = 'true'
  form.setAttribute('aria-busy', 'true')
  submit.disabled = true
  submit.classList.add('is-loading')
  label.textContent = appText(locale, 'generatingOffers')
  feedback.textContent = ''
  if (popup) closeShopResultPopup(popup)
  try {
    const response = await request('/api/customer/shop', { productUrl })
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: string } | null
      feedback.textContent = response.status === 429
        ? appText(locale, 'rateLimited')
        : error?.error === 'destination_required'
        ? appText(locale, 'destinationRequired')
        : error?.error === 'destination_unavailable'
          ? appText(locale, 'destinationUnavailable')
          : error?.error === 'feature_temporarily_unavailable'
            ? featureUnavailableText(locale)
            : appText(locale, 'actionError')
      return true
    }
    const data = await response.json() as { offers: CustomerShopOffer[] } & ShopEstimate
    const renderedOffers = renderShopOffers(locale, data.offers)
    result.innerHTML = renderedOffers.length > 0 && !popup
      ? `${renderShopEstimate(locale, data)}${renderedOffers}` : renderedOffers
    if (popup) popup.hidden = renderedOffers.length === 0
    if (renderedOffers.length > 0) {
      if (popup && typeof document !== 'undefined') document.body.classList.add('customer-dialog-open')
      dialog?.focus()
      try { onGenerated() } catch { /* Analytics cannot block a usable shopping link. */ }
    }
    return true
  } catch {
    feedback.textContent = appText(locale, 'actionError')
    return true
  } finally {
    form.dataset.submitting = 'false'
    form.setAttribute('aria-busy', 'false')
    submit.disabled = false
    submit.classList.remove('is-loading')
    label.textContent = appText(locale, 'createOffers')
  }
}

export async function submitCustomerOrderReference(input: {
  form: HTMLFormElement
  result: HTMLElement | null
  orderId: FormDataEntryValue | null
  locale: PublicLocale
  request?: ShopRequest
  onCreated?: () => void
}): Promise<boolean> {
  const { form, result, orderId, locale, request = postCustomerJson,
    onCreated = () => trackMetaCashlyFunnelEvent('CashbackRefAdded') } = input
  if (form.dataset.submitting === 'true') return false
  form.dataset.submitting = 'true'
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  if (submit) submit.disabled = true
  try {
    const response = await request('/api/customer/orders', { orderId })
    if (!result) return true
    if (!response.ok) {
      const data = await response.json().catch(() => null) as { error?: string } | null
      result.textContent = response.status === 429 ? appText(locale, 'rateLimited')
        : data?.error === 'feature_temporarily_unavailable' ? featureUnavailableText(locale)
        : data?.error === 'invalid_order_id' ? appText(locale, 'invalidOrderId')
        : data?.error === 'already_claimed' ? appText(locale, 'orderClaimConflict')
          : appText(locale, 'actionError')
      return true
    }
    const data = await response.json() as { claimCreated?: boolean; claimStatus?: 'awaiting_order' | 'pending' | 'cancelled' }
    const statusText = data.claimStatus === 'pending' ? appText(locale, 'orderVerified')
      : data.claimStatus === 'cancelled' ? appText(locale, 'orderNotEligible')
        : appText(locale, 'orderSubmittedBody')
    result.innerHTML = `<div class="customer-order-success" role="status"><h2>${appText(locale, 'orderSubmittedTitle')}</h2><p>${statusText}</p><p>${appText(locale, 'orderSubmittedNotice')}</p><a class="customer-button customer-button--primary" href="/app/orders">${appText(locale, 'orders')}</a></div>`
    form.hidden = true
    if (response.status === 201 && data.claimCreated === true) {
      try { onCreated() } catch { /* Analytics cannot block an accepted reference. */ }
    }
    return true
  } catch {
    if (result) result.textContent = appText(locale, 'actionError')
    return true
  } finally {
    if (!form.hidden) {
      form.dataset.submitting = 'false'
      if (submit) submit.disabled = false
    }
  }
}

/** The server holds the pending Order ID in an encrypted HttpOnly cookie. No browser storage is trusted. */
export async function resumePendingOrderHandoff(input: {
  locale: PublicLocale; result: HTMLElement | null; request?: ShopRequest; onCreated?: () => void
}): Promise<boolean> {
  const { locale, result, request = postCustomerJson,
    onCreated = () => trackMetaCashlyFunnelEvent('CashbackRefAdded') } = input
  try {
    const response = await request('/api/customer/order-handoff/resume', {})
    if (response.status === 204) return false
    if (!response.ok) {
      if (result) result.textContent = response.status === 410 ? pendingOrderResultText(locale, 'expired')
        : response.status === 409 ? appText(locale, 'orderClaimConflict') : pendingOrderResultText(locale, 'failure')
      return true
    }
    const data = await response.json() as { claimCreated?: boolean }
    if (result) result.innerHTML = `<p>${escapeHtml(pendingOrderResultText(locale, 'success'))}</p><a href="/app/orders">${escapeHtml(appText(locale, 'myOrders'))} →</a>`
    if (response.status === 201 && data.claimCreated === true) {
      try { onCreated() } catch { /* Meta cannot block a valid claim. */ }
    }
    return true
  } catch {
    if (result) result.textContent = pendingOrderResultText(locale, 'failure')
    return true
  }
}

let stopCustomerSidebarMediaListener: (() => void) | null = null

function installCustomerInteractions(root: HTMLElement, rerender: () => void, locale: PublicLocale = 'ar', preview = false, replacementPreview = false): void {
  stopCustomerSidebarMediaListener?.(); stopCustomerSidebarMediaListener = null
  if (preview) {
    root.querySelectorAll<HTMLAnchorElement>('a[href^="/app"]').forEach((link) => {
      const url = new URL(link.href)
      url.searchParams.set('cashly_preview', new URLSearchParams(location.search).get('cashly_preview') ?? 'empty')
      url.searchParams.set('locale', locale)
      link.href = url.href
    })
  }
  const layout = root.querySelector<HTMLElement>('[data-customer-layout]')
  const sidebarToggle = root.querySelector<HTMLButtonElement>('[data-customer-sidebar-toggle]')
  root.querySelectorAll<HTMLImageElement>('[data-promo-image]').forEach((image) => {
    image.addEventListener('error', () => {
      image.hidden = true
      const fallback = image.parentElement?.querySelector<HTMLElement>('.promo-image-fallback')
      if (fallback) fallback.hidden = false
    }, { once: true })
  })
  const wideScreen = window.matchMedia('(min-width: 901px)').matches
  const sidebarCanExpand = window.matchMedia('(min-width: 821px)').matches
  let expanded = wideScreen
  try {
    const preference = window.localStorage.getItem('cashly.sidebar.expanded')
    if (sidebarCanExpand && preference !== null) expanded = preference === 'true'
  } catch { /* private mode */ }
  const applySidebar = () => {
    layout?.classList.toggle('is-expanded', expanded)
    sidebarToggle?.setAttribute('aria-expanded', String(expanded))
    const label = appText(locale, expanded ? 'collapseNavigation' : 'expandNavigation')
    sidebarToggle?.setAttribute('aria-label', label)
    sidebarToggle?.setAttribute('title', label)
  }
  applySidebar()
  const desktopSidebar = window.matchMedia('(min-width: 901px)')
  const sidebarBreakpoint = window.matchMedia('(min-width: 821px)')
  const syncSidebarToViewport = () => {
    let preference: string | null = null
    try { preference = window.localStorage.getItem('cashly.sidebar.expanded') } catch { /* private mode */ }
    expanded = sidebarBreakpoint.matches && (preference === null ? desktopSidebar.matches : preference === 'true')
    applySidebar()
  }
  sidebarBreakpoint.addEventListener('change', syncSidebarToViewport)
  desktopSidebar.addEventListener('change', syncSidebarToViewport)
  stopCustomerSidebarMediaListener = () => {
    sidebarBreakpoint.removeEventListener('change', syncSidebarToViewport)
    desktopSidebar.removeEventListener('change', syncSidebarToViewport)
  }
  sidebarToggle?.addEventListener('click', () => {
    expanded = !expanded; applySidebar()
    try { window.localStorage.setItem('cashly.sidebar.expanded', String(expanded)) } catch { /* private mode */ }
  })
  const carousel = root.querySelector<HTMLElement>('[data-promo-carousel]')
  const moveCarousel = (forward: boolean) => {
    if (!carousel) return
    const card = carousel.querySelector<HTMLElement>('.promo-product')
    const step = (card?.offsetWidth ?? 240) + 16
    if (forward && Math.abs(carousel.scrollLeft) + carousel.clientWidth >= carousel.scrollWidth - step / 2) {
      carousel.scrollTo({ left: 0, behavior: 'smooth' }); return
    }
    carousel.scrollBy({ left: (forward ? 1 : -1) * step * (locale === 'ar' ? -1 : 1), behavior: 'smooth' })
  }
  root.querySelector('[data-promo-prev]')?.addEventListener('click', () => moveCarousel(false))
  root.querySelector('[data-promo-next]')?.addEventListener('click', () => moveCarousel(true))
  if (carousel) {
    const dots = [...root.querySelectorAll<HTMLButtonElement>('[data-promo-dot]')]
    const updateDots = () => {
      const max = Math.max(0, carousel.scrollWidth - carousel.clientWidth)
      const selected = max ? Math.round(Math.abs(carousel.scrollLeft) / max * (dots.length - 1)) : 0
      dots.forEach((dot, index) => { dot.disabled = max === 0 && index !== 0; dot.setAttribute('aria-current', String(index === selected)) })
    }
    carousel.addEventListener('scroll', updateDots, { passive: true })
    dots.forEach((dot, index) => dot.addEventListener('click', () => {
      const max = Math.max(0, carousel.scrollWidth - carousel.clientWidth)
      carousel.scrollTo({ left: (locale === 'ar' ? -1 : 1) * max * index / Math.max(1, dots.length - 1), behavior: 'smooth' })
    }))
    updateDots()
  }
  if (carousel?.dataset.autoplay === 'true' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const interval = Math.min(30, Math.max(3, Number(carousel.dataset.interval) || 5)) * 1000
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || carousel.matches(':hover') || carousel.contains(document.activeElement)) return
      moveCarousel(true)
    }, interval)
    // The rendered route is replaced on navigation/retry; stop the old timer then.
    const observer = new MutationObserver(() => { if (!carousel.isConnected) { window.clearInterval(timer); observer.disconnect() } })
    observer.observe(root, { childList: true, subtree: true })
  }
  const dealGrid = root.querySelector<HTMLElement>('[data-deals-grid]')
  const dealSearch = root.querySelector<HTMLInputElement>('[data-deals-search]')
  const dealCategory = root.querySelector<HTMLSelectElement>('[data-deals-category]')
  const dealSort = root.querySelector<HTMLSelectElement>('[data-deals-sort]')
  if (dealGrid && dealSearch && dealCategory && dealSort) {
    const cards = [...dealGrid.querySelectorAll<HTMLElement>('[data-deal-item]')]
    const selected = new URLSearchParams(location.search).get('category')
    if (selected && [...dealCategory.options].some(option => option.value === selected)) dealCategory.value = selected
    const priceCents = (card: HTMLElement) => {
      const [whole, fraction = ''] = (card.dataset.dealPrice ?? '0').split('.')
      return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
    }
    const apply = () => {
      const term = dealSearch.value.trim().toLocaleLowerCase(locale)
      const category = dealCategory.value
      let visible = 0
      for (const card of cards) {
        card.hidden = !!term && !card.dataset.dealTitle?.includes(term)
          || !!category && !card.dataset.promoCategory?.split(' ').includes(category)
        if (!card.hidden) visible++
      }
      const ordered = [...cards].sort((a,b) => dealSort.value === 'curated' ? cards.indexOf(a) - cards.indexOf(b)
        : priceCents(a) === priceCents(b) ? cards.indexOf(a) - cards.indexOf(b)
          : (priceCents(a) < priceCents(b) ? -1 : 1) * (dealSort.value === 'high' ? -1 : 1))
      ordered.forEach(card => dealGrid.append(card))
      const empty = root.querySelector<HTMLElement>('[data-deals-empty]')
      if (empty) empty.hidden = visible !== 0
    }
    dealSearch.addEventListener('input', apply)
    dealCategory.addEventListener('change', apply)
    dealSort.addEventListener('change', apply)
    apply()
  }
  root.querySelectorAll<HTMLButtonElement>('[data-promo-coupon-code]').forEach(button => button.addEventListener('click', async () => {
    const status = root.querySelector<HTMLElement>('[data-promo-shop-status]')
    if (!status || !button.dataset.promoCouponCode) return
    try {
      await navigator.clipboard.writeText(button.dataset.promoCouponCode)
      status.textContent = promoWords(locale).copied
    } catch {
      status.textContent = promoWords(locale).copyManually
    }
  }))
  const menu = root.querySelector<HTMLButtonElement>('[data-customer-menu]')
  const mobile = root.querySelector<HTMLElement>('[data-customer-mobile-nav]')
  const mobileBackdrop = root.querySelector<HTMLElement>('.customer-mobile-nav-backdrop')
  const close = (returnFocus = false) => {
    if (!menu || !mobile) return
    mobile.hidden = true
    if (mobileBackdrop) mobileBackdrop.hidden = true
    menu.setAttribute('aria-expanded', 'false')
    if (returnFocus) menu.focus()
  }
  menu?.addEventListener('click', () => {
    if (!mobile) return
    mobile.hidden = !mobile.hidden
    if (mobileBackdrop) mobileBackdrop.hidden = mobile.hidden
    menu.setAttribute('aria-expanded', String(!mobile.hidden))
    if (!mobile.hidden) mobile.querySelector<HTMLElement>('[data-customer-mobile-close]')?.focus()
  })
  root.querySelectorAll<HTMLElement>('[data-customer-mobile-close]').forEach((control) => control.addEventListener('click', () => close(true)))
  root.addEventListener('keydown', (event) => { if (event.key === 'Escape' && mobile && !mobile.hidden) close(true) })
  root.querySelectorAll('[data-customer-logout]').forEach((button) => button.addEventListener('click', async () => {
    customerRequests.clear()
    verifiedCustomerLocale = null
    const csrf = csrfCookie()
    if (!csrf) { rerender(); return }
    const result = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: '{}' })
    if (result.ok) location.assign('/')
    else if (result.status === 429) {
      const existing = root.querySelector<HTMLElement>('[data-rate-limit-message]')
      if (existing) existing.textContent = appText(locale, 'rateLimited')
      else root.querySelector<HTMLElement>('.customer-main')?.insertAdjacentHTML(
        'afterbegin',
        `<p class="customer-result" data-rate-limit-message role="alert">${appText(locale, 'rateLimited')}</p>`,
      )
    } else rerender()
  }))
  root.querySelector<HTMLElement>('[data-customer-retry]')?.addEventListener('click', rerender)
  root.querySelector<HTMLAnchorElement>('[data-customer-login][aria-disabled="true"]')?.addEventListener('click', (event) => event.preventDefault())
  root.querySelectorAll<HTMLButtonElement>('[data-order-toggle]').forEach((button) => button.addEventListener('click', () => {
    const detailsId = button.getAttribute('aria-controls')
    const details = detailsId ? root.querySelector<HTMLElement>(`#${detailsId}`) : null
    if (!details) return
    const expanded = button.getAttribute('aria-expanded') === 'true'
    button.setAttribute('aria-expanded', String(!expanded))
    details.hidden = expanded
    const label = button.querySelector<HTMLElement>('[data-order-toggle-label]')
    if (label) label.textContent = appText(locale, expanded ? 'viewDetails' : 'hideDetails')
  }))
  if (replacementPreview) {
    root.querySelectorAll<HTMLFormElement>('[data-replacement-form]').forEach((form) => form.addEventListener('submit', (event) => {
      event.preventDefault()
      const selected = form.querySelector<HTMLInputElement>('[data-replacement-method]:checked')
      const card = selected?.closest<HTMLElement>('[data-replacement-method-card]')
      const destination = [...(card?.querySelectorAll<HTMLInputElement>('[data-replacement-destination]') ?? [])].map((input) => input.value).filter(Boolean).at(-1) ?? ''
      const method = card?.querySelector('strong')?.textContent?.trim() ?? ''
      if (!selected || !destination || !window.confirm(`${appText(locale, 'replacementConfirm')}\n${formatCustomerUsd(form.dataset.amount ?? '')}\n${method} · ••••${destination.slice(-4)}`)) return
      const result = form.parentElement?.querySelector<HTMLElement>('[data-replacement-result]')
      if (result) result.textContent = appText(locale, 'replacementSuccess')
      form.hidden = true
    }))
  }
  if (!preview) {
    root.querySelectorAll<HTMLAnchorElement>('[data-customer-notification-open]').forEach(link=>link.addEventListener('click',async event=>{
      if(link.dataset.unread!=='true')return
      event.preventDefault()
      const notificationId=link.dataset.customerNotificationOpen
      const destination=link.href
      if(!notificationId)return
      try{
        const result=await postCustomerJson(`/api/customer/notifications/${encodeURIComponent(notificationId)}/read`,{})
        if(result.ok){
          const body=await result.json() as {unreadNotificationCount:number}
          const card=link.closest<HTMLElement>('[data-customer-notification]')
          card?.classList.remove('is-unread');card?.querySelector('.customer-unread-dot')?.remove();card?.querySelector('.sr-only')?.remove();link.dataset.unread='false'
          root.querySelectorAll<HTMLElement>('[data-customer-unread-count]').forEach(badge=>{
            if(body.unreadNotificationCount<1){badge.remove();return}
            badge.textContent=body.unreadNotificationCount>9?'9+':String(body.unreadNotificationCount)
            badge.setAttribute('aria-label',unreadCountLabel(locale,body.unreadNotificationCount))
          })
        }
      }finally{location.assign(destination)}
    }))
    root.querySelector<HTMLFormElement>('[data-shop-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget as HTMLFormElement
      const result = root.querySelector<HTMLElement>('[data-shop-result]')
      const feedback = root.querySelector<HTMLElement>('[data-shop-feedback]')
      const popup = root.querySelector<HTMLElement>('[data-shop-popup]')
      const dialog = root.querySelector<HTMLElement>('[data-shop-dialog]')
      const submit = form.querySelector<HTMLButtonElement>('[data-shop-submit]')
      const label = submit?.querySelector<HTMLElement>('[data-shop-submit-label]')
      if (!result || !feedback || !submit || !label) return
      await submitCustomerShopLink({
        form, submit, label, result, feedback, popup: popup ?? undefined, dialog: dialog ?? undefined, locale,
        productUrl: new FormData(form).get('productUrl'),
      })
    })
    root.querySelector<HTMLButtonElement>('[data-shop-popup-close]')?.addEventListener('click', (event) => {
      const popup = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-shop-popup]')
      const submit = root.querySelector<HTMLButtonElement>('[data-shop-submit]')
      if (popup) closeShopResultPopup(popup, submit ?? undefined)
    })
    root.querySelector<HTMLElement>('[data-shop-popup]')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      const submit = root.querySelector<HTMLButtonElement>('[data-shop-submit]')
      closeShopResultPopup(event.currentTarget as HTMLElement, submit ?? undefined)
    })
    root.querySelector<HTMLElement>('[data-shop-popup], .customer-shop-inline-result')?.addEventListener('click', async (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-copy-shop-url]')
      const url = button?.dataset.copyShopUrl
      if (!button || !url) return
      await navigator.clipboard.writeText(url).catch(() => undefined)
    })

    root.querySelector<HTMLFormElement>('[data-order-claim-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget as HTMLFormElement
      await submitCustomerOrderReference({ form, result: root.querySelector<HTMLElement>('[data-order-claim-result]'),
        orderId: new FormData(form).get('orderId'), locale })
    })

    root.querySelector<HTMLFormElement>('[data-withdraw-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget as HTMLFormElement
      if (form.dataset.submitting === 'true') return
      const draftAllocations = [...form.querySelectorAll<HTMLElement>('[data-method-card]')].flatMap((card) => {
        const enabled = card.querySelector<HTMLInputElement>('[data-method-enabled]')
        if (!enabled?.checked) return []
        const destinationType = card.querySelector<HTMLInputElement>('[data-destination-type]')?.value
        const destinationData = Object.fromEntries([...card.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-destination]')].filter(input => input.value.trim() !== '').map((input) => [input.dataset.destination!, input.value]))
        return [{
          paymentMethodId: Number(enabled.value),
          amountUsd: card.querySelector<HTMLInputElement>('[data-allocation-amount]')?.value ?? '',
          destinationType,
          ...(destinationType === 'manual_payout' ? { presentationRevision: Number(card.querySelector<HTMLInputElement>('[data-presentation-revision]')?.value) } : {}),
          destinationData,
          methodLabel: card.querySelector('strong')?.textContent?.trim() ?? '',
        }]
      })
      const expectedAmountUsd = form.dataset.expected ?? ''
      const masked = draftAllocations.map((allocation) => {
        const destination = Object.values(allocation.destinationData).at(-1) ?? ''
        return `${allocation.methodLabel} · ${allocation.amountUsd} · ••••${destination.slice(-4)}`
      }).join('\n')
      if (!window.confirm(`${appText(locale, 'confirmWithdrawal')}\n${formatCustomerUsd(expectedAmountUsd)}\n${masked}`)) return
      const result = root.querySelector<HTMLElement>('[data-withdraw-result]')
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
      form.dataset.submitting = 'true'
      if (submit) submit.disabled = true
      const requestKey = form.dataset.idempotencyKey ?? crypto.randomUUID()
      form.dataset.idempotencyKey = requestKey
      let successful = false
      try {
        const allocations = draftAllocations.map(({ methodLabel: _methodLabel, ...allocation }) => allocation)
        const response = await postCustomerJson('/api/customer/withdrawals', {
          expectedAmountUsd, allocations, idempotencyKey: requestKey, confirmed: true,
        })
        successful = response.ok
        if (successful) {
          if (result) result.textContent = appText(locale, 'withdrawalSuccess')
          window.setTimeout(rerender, 700)
        } else if (result) result.textContent = await actionFailureText(locale, response)
      } catch {
        if (result) result.textContent = appText(locale, 'actionError')
      } finally {
        form.dataset.submitting = 'false'
        if (!successful && submit) submit.disabled = false
      }
    })

    root.querySelectorAll<HTMLFormElement>('[data-replacement-form]').forEach((form) => form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (form.dataset.submitting === 'true') return
      const selected = form.querySelector<HTMLInputElement>('[data-replacement-method]:checked')
      const card = selected?.closest<HTMLElement>('[data-replacement-method-card]')
      const destinationType = card?.querySelector<HTMLInputElement>('[data-replacement-destination-type]')?.value
      const destinationData = Object.fromEntries([...(card?.querySelectorAll<HTMLInputElement>('[data-replacement-destination]') ?? [])].map((input) => [input.dataset.replacementDestination!, input.value]))
      if (!selected || !card || (destinationType !== 'usdt_wallet' && destinationType !== 'mobile_topup')) return
      const destination = Object.values(destinationData).at(-1) ?? ''
      const method = card.querySelector('strong')?.textContent?.trim() ?? ''
      if (!window.confirm(`${appText(locale, 'replacementConfirm')}\n${formatCustomerUsd(form.dataset.amount ?? '')}\n${method} · ••••${destination.slice(-4)}`)) return
      const result = form.parentElement?.querySelector<HTMLElement>('[data-replacement-result]')
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
      form.dataset.submitting = 'true'
      if (submit) submit.disabled = true
      const key = form.dataset.idempotencyKey ?? crypto.randomUUID()
      form.dataset.idempotencyKey = key
      let successful = false
      try {
        const response = await postCustomerJson(`/api/customer/replacements/${encodeURIComponent(form.dataset.reference ?? '')}`, {
          paymentMethodId: Number(selected.value), destinationType, destinationData,
          idempotencyKey: key, confirmed: true,
        })
        successful = response.ok
        if (successful) {
          if (result) result.textContent = appText(locale, 'replacementSuccess')
          window.setTimeout(rerender, 700)
        } else if (result) result.textContent = response.status === 409
          ? appText(locale, 'replacementUnavailable') : await actionFailureText(locale, response)
      } catch {
        if (result) result.textContent = appText(locale, 'actionError')
      } finally {
        form.dataset.submitting = 'false'
        if (!successful && submit) submit.disabled = false
      }
    }))

    const localeForm = root.querySelector<HTMLFormElement>('[data-locale-form]')
    localeForm?.querySelector<HTMLSelectElement>('select[name="locale"]')?.addEventListener('change', () => localeForm.requestSubmit())
    localeForm?.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget as HTMLFormElement
      if (preview) {
        const url = new URL(location.href)
        url.searchParams.set('locale', String(new FormData(form).get('locale') ?? 'ar'))
        location.assign(url.href)
        return
      }
      const selectedLocale = normalizePublicLocale(String(new FormData(form).get('locale')))
      const response = await postCustomerJson('/api/customer/locale', { locale: selectedLocale })
      if (response.ok) {
        verifiedCustomerLocale = selectedLocale
        persistPublicLocale(selectedLocale)
        rerender()
      }
      else { const result = root.querySelector<HTMLElement>('[data-locale-result]'); if (result) result.textContent = await actionFailureText(locale, response) }
    })

    root.querySelector<HTMLFormElement>('[data-country-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault()
      const form = event.currentTarget as HTMLFormElement
      const response = await postCustomerJson('/api/customer/country', {
        countryCode: new FormData(form).get('countryCode'),
      })
      if (response.ok) rerender()
      else {
        const result = root.querySelector<HTMLElement>('[data-country-result]')
        if (result) result.textContent = response.status === 422
          ? appText(locale, 'destinationUnavailable')
          : await actionFailureText(locale, response)
      }
    })

  }
  document.onkeydown = (event) => { if (event.key === 'Escape') close() }
}

let customerNavigationGeneration = 0
let verifiedCustomerLocale: PublicLocale | null = null
const navigationRoots = new WeakSet<HTMLElement>()

function installCustomerNavigation(root: HTMLElement): void {
  if (navigationRoots.has(root)) return
  navigationRoots.add(root)
  let currentUrl = location.href
  const navigate = () => {
    const previous = currentUrl
    currentUrl = location.href
    trackMetaPageView()
    // Match the acquisition capture and same-origin referrer of document navigation.
    void captureAcquisitionEntry(previous)
    void initializeCustomerApp(root)
    window.scrollTo(0, 0)
  }
  root.addEventListener('click', event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
      || link.target || link.hasAttribute('download') || link.hasAttribute('data-customer-notification-open')) return
    const url = new URL(link.href)
    if (url.origin !== location.origin || url.hash || !/^\/app(?:\/|$)/.test(url.pathname)) return
    event.preventDefault()
    history.pushState(null, '', url)
    navigate()
  })
  window.addEventListener('popstate', navigate)
  window.addEventListener('pagehide', () => { customerRequests.clear(); verifiedCustomerLocale = null })
  // A login in another tab may replace the shared HttpOnly cookie. Discard UI
  // snapshots when this tab leaves visibility; navigation verifies /api/me again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { customerRequests.clear(); verifiedCustomerLocale = null }
  })
  window.addEventListener('pageshow', event => { if (event.persisted) { customerRequests.clear(); void initializeCustomerApp(root) } })
}

export async function initializeCustomerApp(root: HTMLElement, pathname = location.pathname): Promise<void> {
  installCustomerNavigation(root)
  const navigation = ++customerNavigationGeneration
  const route = normalizeCustomerAppRoute(pathname)
  const query = new URLSearchParams(location.search)
  const previewMode = import.meta.env.DEV ? query.get('cashly_preview') : null
  const preview = import.meta.env.DEV && ['empty','replacement','providers-telegram','providers-both','promotions'].includes(previewMode ?? '')
  const replacementPreview = import.meta.env.DEV && previewMode === 'replacement'

  const run = async () => {
    if (navigation !== customerNavigationGeneration) return
    if (import.meta.env.DEV && previewMode === 'login') {
      root.innerHTML = renderCustomerLogin(normalizePublicLocale(query.get('locale')), true)
      return
    }
    // A public-site preference may differ from this authenticated account's
    // server locale. Only a locale verified in this document can label loading.
    const bootstrapLocale = preview ? normalizePublicLocale(query.get('locale')) : verifiedCustomerLocale
    let locale: PublicLocale = bootstrapLocale ?? 'ar'
    if (bootstrapLocale) {
      document.documentElement.lang = locale
      document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
    } else {
      document.documentElement.lang = 'und'
      document.documentElement.dir = 'auto'
    }
    document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute('content', 'noindex,nofollow')
    document.title = bootstrapLocale ? `Cashly · ${appText(locale, 'appName')}` : 'Cashly'
    root.innerHTML = bootstrapLocale ? renderCustomerLoading(locale, route)
      : '<div class="customer-loading" role="status"><span class="customer-loader" aria-hidden="true"></span></div>'
    if (bootstrapLocale) installCustomerInteractions(root, run, locale, preview, replacementPreview)
    let meUnreadCount=0
    try {
      let data: unknown
      if (preview) {
        data = previewMode === 'promotions' && (route === '/app/deals' || route === '/app/orders')
          ? (await import('./customer-preview-fixtures')).promotionPreviewData(route)
          : previewData(route, locale, previewMode)
        if (route === '/app/account') data = { ...(data as object), signInMethods: previewMode === 'providers-both'
          ? { telegram: true, google: true } : { telegram: true, google: false } }
      } else {
        const meResponse = await customerRequests.get('/api/me')
        if (navigation !== customerNavigationGeneration) return
        if (meResponse.status === 401) {
          verifiedCustomerLocale = null
          root.innerHTML = renderCustomerLogin(locale)
          installCustomerInteractions(root, run, locale, preview, replacementPreview)
          return
        }
        if (!meResponse.ok) {
          if (meResponse.status === 429) {
            root.innerHTML = renderError(locale, route, 'rateLimited')
            installCustomerInteractions(root, run, locale, preview, replacementPreview)
            return
          }
          throw new Error('session unavailable')
        }
        const me = await meResponse.json() as CustomerMeResponse
        if (navigation !== customerNavigationGeneration) return
        customerRequests.setScope(me.cacheScope ?? '', me.locale)
        meUnreadCount=me.unreadNotificationCount
        locale = normalizePublicLocale(me.locale)
        verifiedCustomerLocale = locale
        persistPublicLocale(locale)
        document.documentElement.lang = locale
        document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
        if (bootstrapLocale !== locale) {
          root.innerHTML = renderCustomerLoading(locale, route)
          installCustomerInteractions(root, run, locale, preview, replacementPreview)
        }
        const onboardingLocation = countryOnboardingLocation(
          me.destinationCountryConfirmed,
          `${location.pathname}${location.search}`,
        )
        if (onboardingLocation) {
          location.replace(onboardingLocation)
          return
        }
        const response = route === '/app/shop' || route === '/app/orders/add' || route === '/app/support' || route.startsWith('/app/support/')
          ? Response.json(me)
          : await customerRequests.get(customerAppEndpointFor(route, location.search))
        if (navigation !== customerNavigationGeneration) return
        if (response.status === 401) {
          verifiedCustomerLocale = null
          root.innerHTML = renderCustomerLogin(locale)
          installCustomerInteractions(root, run, locale, preview, replacementPreview)
          return
        }
        if (!response.ok) {
          if (response.status === 429) {
            root.innerHTML = renderError(locale, route, 'rateLimited')
            installCustomerInteractions(root, run, locale, preview, replacementPreview)
            return
          }
          throw new Error('customer read unavailable')
        }
        data = await response.json()
        if (route === '/app') {
          const dashboardResponse = await customerRequests.get('/api/customer/dashboard')
          if (navigation !== customerNavigationGeneration) return
          if (!dashboardResponse.ok) {
            if (dashboardResponse.status === 429) {
              root.innerHTML = renderError(locale, route, 'rateLimited')
              installCustomerInteractions(root, run, locale, preview, replacementPreview)
              return
            }
            throw new Error('customer dashboard unavailable')
          }
          data = { promotion: data, dashboard: await dashboardResponse.json() }
        }
        if (route === '/app/account') {
          const methodsResponse = await customerRequests.get('/api/customer/sign-in-methods')
          if (!methodsResponse.ok) {
            if (methodsResponse.status === 429) {
              root.innerHTML = renderError(locale, route, 'rateLimited')
              installCustomerInteractions(root, run, locale, preview, replacementPreview)
              return
            }
            throw new Error('sign-in methods unavailable')
          }
          data = { ...(data as object), signInMethods: await methodsResponse.json() }
        }
        if (route === '/app/withdrawals') {
          const [optionsResponse, replacementsResponse] = await Promise.all([
            customerRequests.get('/api/customer/withdrawal-options'),
            customerRequests.get('/api/customer/replacements'),
          ])
          if (!optionsResponse.ok || !replacementsResponse.ok) {
            if (optionsResponse.status === 429 || replacementsResponse.status === 429) {
              root.innerHTML = renderError(locale, route, 'rateLimited')
              installCustomerInteractions(root, run, locale, preview, replacementPreview)
              return
            }
            throw new Error('withdrawal options unavailable')
          }
          data = { ...(data as object), options: await optionsResponse.json(), replacements: await replacementsResponse.json() }
        }
      }
      if (navigation !== customerNavigationGeneration) return
      root.innerHTML = renderCustomerAppPage(route, locale, data, preview,preview?0:meUnreadCount)
      installCustomerInteractions(root, run, locale, preview, replacementPreview)
      if (!preview && route === '/app') {
        const banner = document.createElement('div')
        banner.className = 'customer-order-handoff-result customer-neon-card'
        banner.setAttribute('role', 'status')
        root.querySelector('.customer-dashboard')?.prepend(banner)
        void resumePendingOrderHandoff({ locale, result: banner }).then(resumed => { if (!resumed) banner.remove() })
      }
    } catch {
      if (navigation !== customerNavigationGeneration) return
      root.innerHTML = renderError(locale, route)
      installCustomerInteractions(root, run, locale, preview, replacementPreview)
    }
  }
  await run()
}

export async function initializeCountryOnboarding(root: HTMLElement): Promise<void> {
  const query = new URLSearchParams(location.search)
  const returnTarget = safeCountryOnboardingReturn(query.get('return_to'))
  const bootstrapLocale = query.has('locale') ? normalizePublicLocale(query.get('locale')) : null
  let locale = bootstrapLocale ?? 'ar'
  document.documentElement.lang = bootstrapLocale ?? 'und'
  document.documentElement.dir = bootstrapLocale ? locale === 'ar' ? 'rtl' : 'ltr' : 'auto'
  document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute('content', 'noindex,nofollow')
  document.title = bootstrapLocale ? `Cashly · ${appText(locale, 'countryOnboardingTitle')}` : 'Cashly'
  root.innerHTML = bootstrapLocale
    ? `<main class="customer-login country-onboarding" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><section class="country-onboarding-card customer-neon-card"><span class="customer-loader" aria-hidden="true"></span><p>${appText(locale, 'loading')}</p></section></main>`
    : '<main class="customer-login country-onboarding" lang="und" dir="auto"><section class="country-onboarding-card customer-neon-card" role="status"><span class="customer-loader" aria-hidden="true"></span></section></main>'

  const meResponse = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
  if (meResponse.status === 401) {
    root.innerHTML = renderCustomerLogin(locale)
    installCustomerInteractions(root, () => { void initializeCountryOnboarding(root) }, locale)
    return
  }
  if (!meResponse.ok) {
    root.innerHTML = `<main class="customer-login country-onboarding" lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><section class="country-onboarding-card customer-neon-card" role="alert"><h1>${appText(locale, 'loadError')}</h1></section></main>`
    return
  }
  const me = await meResponse.json() as CustomerMeResponse
  locale = normalizePublicLocale(me.locale)
  persistPublicLocale(locale)
  document.documentElement.lang = locale
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
  document.title = `Cashly · ${appText(locale, 'countryOnboardingTitle')}`
  if (me.destinationCountryConfirmed) {
    location.replace(returnTarget)
    return
  }

  root.innerHTML = renderCountryOnboarding(locale, me.destinationCountryCode)
  root.querySelector<HTMLFormElement>('[data-country-onboarding-form]')?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (submit) submit.disabled = true
    const response = await postCustomerJson('/api/customer/country', {
      countryCode: new FormData(form).get('countryCode'),
    })
    if (response.ok) {
      location.replace(returnTarget)
      return
    }
    const result = root.querySelector<HTMLElement>('[data-country-result]')
    if (result) result.textContent = response.status === 422
      ? appText(locale, 'destinationUnavailable') : await actionFailureText(locale, response)
    if (submit) submit.disabled = false
  })
}
