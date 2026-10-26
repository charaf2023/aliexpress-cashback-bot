import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  customerAppRoutes,
  countryOnboardingLocation,
  countryOnboardingRoute,
  closeShopResultPopup,
  formatCustomerUsd,
  initializeIdentityDecision,
  normalizeCustomerAppRoute,
  renderCountryOnboarding,
  renderCustomerAppPage,
  renderIdentityDecision,
  renderCustomerLogin,
  renderShopOffers,
  resumePendingOrderHandoff,
  safeCountryOnboardingReturn,
  submitCustomerShopLink,
  submitCustomerOrderReference,
} from './src/customer-app'
import { appText, customerAppTranslationsComplete, featureUnavailableText } from './src/customer-app-i18n'

const zeroBalance = {
  availableUsd: '0', processingUsd: '0', totalUsd: '0', paidUsd: '0',
  minimumWithdrawalUsd: '5.00', canRequestWithdrawal: false,
  remainingToMinimumUsd: '5.00', excludedNonUsdItemCount: 0,
}
const homeData = {
  promotion: { generatedAt: '2026-10-15T00:00:00.000Z', campaign: null },
  dashboard: { locale: 'en', balance: zeroBalance, counts: { trackedOrderCount: 0, withdrawalCount: 0 }, estimatedEarningsUsd: '0' },
}
const usdtFields = [
  { key: 'walletNetwork', label: 'Wallet network', help: 'Network', order: 10, required: true, inputType: 'text', maxLength: 64 },
  { key: 'walletAddress', label: 'Wallet address', help: 'Address', order: 20, required: true, inputType: 'text', maxLength: 256 },
]
const mobileFields = [
  { key: 'phoneNumber', label: 'Phone number', help: 'Phone', order: 10, required: true, inputType: 'tel', maxLength: 32 },
  { key: 'mobileOperator', label: 'Mobile operator', help: 'Operator', order: 20, required: true, inputType: 'text', maxLength: 100 },
]

describe('Cashly authenticated customer web app', () => {
  it('covers every authenticated route and preserves Arabic RTL by default', () => {
    expect(customerAppRoutes).toEqual(['/app', '/app/deals', '/app/balance', '/app/shop', '/app/orders/add', '/app/orders', '/app/cashback', '/app/withdrawals', '/app/notifications', '/app/support', '/app/account'])
    expect(normalizeCustomerAppRoute('/app/deals')).toBe('/app/deals')
    expect(normalizeCustomerAppRoute('/app/unknown')).toBe('/app')
    const html = renderCustomerAppPage('/app', 'ar', homeData)
    expect(html).toContain('lang="ar" dir="rtl"')
    expect(html).toContain('اكتشف عروض AliExpress')
    expect(html).toContain('aria-current="page"')
    expect(html).not.toContain('userId')
  })

  it('shows the compact operational dashboard without large process artwork', () => {
    const html = renderCustomerAppPage('/app', 'en', homeData)
    expect(html).toContain('customer-dashboard-promotion')
    expect(html).toContain('customer-dashboard-quad')
    expect(html.indexOf('customer-dashboard-promotion')).toBeGreaterThan(html.indexOf('data-order-claim-form'))
    expect(html).toContain('customer-dashboard-shortcuts')
    expect(html).toContain('<a href="/app/balance">Balance →</a><a href="/app/orders">My Orders →</a>')
    expect(html).toContain('data-shop-form')
    expect(html).toContain('customer-shop-inline-result')
    expect(html).not.toContain('data-shop-popup')
    expect(html).toContain('data-order-claim-form')
    expect(html).toContain('href="/app/orders"')
    expect(html).not.toContain('how-cashly-artwork')
    expect(html).not.toContain('data-deal-item')
    expect(html).not.toContain('promo-product-image')
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('.customer-dashboard-shortcuts { display: flex; flex-wrap: nowrap;')
    expect(css).toContain('.customer-dashboard-shortcuts a { display: inline-flex; flex: 0 1 auto;')
    expect(css).toContain('min-height: 42px')
  })

  it('shows the four authoritative balance values and reuses the existing customer actions on home', () => {
    const html = renderCustomerAppPage('/app', 'en', {
      promotion: { generatedAt: '2026-10-15T00:00:00.000Z', campaign: { content: { hero: {
        title: { ar: 'عرض', en: '11.11 deal', fr: 'Offre' },
        eyebrow: { ar: 'عرض', en: '11.11', fr: 'Offre' },
        subtitle: { ar: 'تسوّق الآن', en: 'Shop the promotion', fr: 'Profitez de l’offre' },
        ctaText: { ar: 'تسوق', en: 'Shop deal', fr: 'Acheter' }, ctaPath: '/app/deals',
        backgroundImage: '/assets/11-11-test-banner.webp', foregroundImage: null,
        artworkOnly: false, couponSummary: false, autoplay: false, autoplayIntervalSeconds: 5,
      } } } },
      dashboard: { locale: 'en', balance: { ...zeroBalance, availableUsd: '5.25', processingUsd: '3.00', totalUsd: '8.25' }, estimatedEarningsUsd: '1.50', counts: { trackedOrderCount: 2, withdrawalCount: 0 } },
    })
    for (const value of ['$5.25', '$1.50', '$3.00', '$8.25']) expect(html).toContain(value)
    expect(html).toContain('11.11 deal')
    expect(html).toContain('Shop deal')
    expect(html).toContain('data-shop-form')
    expect(html).toContain('data-order-claim-form')
    expect(html).toContain('My Orders →')
    expect(html).toContain('class="promo-home promo-home-hero"')
    expect(html).toContain('class="promo-hero customer-neon-card promo-hero--illustrated"')
    expect(html.indexOf('customer-dashboard-promotion')).toBeGreaterThan(html.indexOf('data-order-claim-form'))
    expect(html).not.toContain('how-cashly-artwork')
    expect(html).not.toContain('promo-hero-mascot')
  })

  it('explains every Balance value without exposing financial internals', () => {
    for (const locale of ['ar', 'en', 'fr'] as const) {
      const html = renderCustomerAppPage('/app/balance', locale, { ...homeData.dashboard, locale })
      expect(html.match(/class="customer-metric-note"/g)).toHaveLength(4)
      expect(html).not.toMatch(/reconciliation|affiliate commission|ledger/i)
    }
    const en = renderCustomerAppPage('/app/balance', 'en', homeData.dashboard)
    expect(en).toContain('Cashback available to withdraw once the minimum is met.')
    expect(en).toContain('An early order estimate, not confirmed or withdrawable.')
    expect(en).toContain('including amounts already reserved for withdrawal')
    expect(en).toContain('Available plus processing cashback, not extra withdrawable money.')
  })

  it('keeps the mobile balance quad and dashboard actions within narrow layouts', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('@media(max-width:600px)')
    expect(css).toContain('.customer-dashboard-quad, .customer-metrics--four.customer-dashboard-quad { grid-template-columns: repeat(2, minmax(0, 1fr));')
    expect(css).toContain('.customer-dashboard-actions { grid-template-columns: 1fr;')
    expect(css).toContain('.customer-dashboard-action form { grid-template-columns: minmax(0, 1fr) auto;')
    expect(css).toContain('@media(max-width:360px)')
    expect(css).toContain('.customer-dashboard-action { min-width: 0;')
  })

  it('starts the desktop sidebar expanded by default, keeps a local preference, and exposes a directional accessible toggle', () => {
    const html = renderCustomerAppPage('/app', 'ar', homeData)
    expect(html).toContain('data-customer-sidebar-toggle aria-expanded="false" aria-controls="customer-sidebar-navigation"')
    expect(html).toContain('customer-sidebar-chevron')
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain("window.matchMedia('(min-width: 901px)').matches")
    expect(source).toContain("window.matchMedia('(min-width: 821px)').matches")
    expect(source).toContain("window.localStorage.getItem('cashly.sidebar.expanded')")
    expect(source).toContain("window.localStorage.setItem('cashly.sidebar.expanded', String(expanded))")
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('[dir="rtl"] .customer-sidebar-toggle[aria-expanded="true"] .customer-sidebar-chevron{transform:rotate(180deg)}')
    expect(css).toContain('@media(min-width:821px) and (max-width:900px)')
    expect(css).toContain('@media(max-width:820px){.customer-layout{transition:none}.customer-sidebar-toggle{display:none}}')
  })

  it('renders complete Arabic, English and French portal translations', () => {
    expect(customerAppTranslationsComplete()).toBe(true)
    expect(renderCustomerLogin('ar', true)).toContain('المتابعة عبر Google')
    expect(renderCustomerLogin('ar', true)).toContain('المتابعة عبر Telegram')
    expect(renderCustomerLogin('en', true)).toContain('Continue with Google')
    expect(renderCustomerLogin('en', true)).toContain('Continue with Telegram')
    expect(renderCustomerLogin('fr', true)).toContain('Continuer avec Google')
    expect(renderCustomerLogin('fr', true)).toContain('Continuer avec Telegram')
    expect(renderCustomerLogin('ar', true)).toContain('سجّل الدخول لتتبع طلباتك')
    expect(renderCustomerLogin('en', true)).toContain('Sign in to track your orders')
    expect(renderCustomerLogin('fr', true)).toContain('Connectez-vous pour suivre vos commandes')
    expect(renderCustomerLogin('en')).toContain('aria-disabled="true"')
  })

  it('uses localized AliExpress reference terminology without bilingual labels or internal reporting copy', () => {
    const en = renderCustomerAppPage('/app/orders/add', 'en', {})
    const ar = renderCustomerAppPage('/app/orders/add', 'ar', {})
    const fr = renderCustomerAppPage('/app/orders/add', 'fr', {})
    expect(en).toContain('Find the Ref. Number under My Orders in AliExpress')
    expect(en).toContain('>Ref. Number<input')
    expect(en).not.toMatch(/رقم المرجع|طلباتي|affiliate reporting/i)
    expect(ar).toContain('رقم المرجع الموجود داخل طلباتي في AliExpress')
    expect(ar).not.toMatch(/Ref\. Number|My Orders|تقارير الشراكة/)
    expect(fr).toContain('numéro de référence dans Mes commandes')
  })

  it('describes confirmed cashback without exposing the internal funding step', () => {
    expect(appText('en', 'status_waiting_for_funding')).toBe('Cashback confirmed — not yet available to withdraw')
    expect(appText('ar', 'status_waiting_for_funding')).toBe('تم تأكيد الكاش باك — لم يصبح متاحاً للسحب بعد')
    expect(appText('fr', 'status_waiting_for_funding')).toBe('Cashback confirmé — pas encore disponible au retrait')
    expect([
      appText('en', 'status_waiting_for_funding'),
      appText('ar', 'status_waiting_for_funding'),
      appText('fr', 'status_waiting_for_funding'),
    ].join(' ')).not.toMatch(/funding|تمويل|financement/i)
  })

  it('renders localized, accessible static order milestones and child-specific mixed stages', () => {
    const base = {
      merchant: 'AliExpress' as const, reference: '4446988276117995', date: '19 Oct 2026',
      status: 'tracking' as const,
      milestone: { type: 'step' as const, step: 3 as const },
      items: [{ status: 'tracking' as const, milestone: { type: 'step' as const, step: 3 as const }, estimatedAmountUsd: '0.08' }],
      summary: { estimatedUsd: '0.08' },
    }
    const en = renderCustomerAppPage('/app/orders', 'en', { items: [base], page: 1, totalPages: 1, total: 1 })
    const ar = renderCustomerAppPage('/app/orders', 'ar', { items: [base], page: 1, totalPages: 1, total: 1 })
    const fr = renderCustomerAppPage('/app/orders', 'fr', { items: [base], page: 1, totalPages: 1, total: 1 })
    expect(en).toContain('Step 3 of 7 — Order receipt confirmed')
    expect(en).toContain('AliExpress confirms that the order was received')
    expect(en).toContain('customer-order-progress-segment is-complete')
    expect(en).toContain('Estimated')
    expect(ar).toContain('الخطوة 3 من 7 — تم تأكيد استلام الطلب')
    expect(fr).toContain('Étape 3 sur 7 — Réception de la commande confirmée')
    expect(en).not.toContain('Buyer Confirmed Receipt')

    const expired = renderCustomerAppPage('/app/orders', 'en', {
      items: [{ ...base, milestone: { type: 'exception', reason: 'verification_expired' }, items: [] }], page: 1, totalPages: 1, total: 1,
    })
    expect(expired).toContain('Verification expired')
    expect(expired).toContain('You may submit the Ref. Number again')
    expect(expired).not.toContain('Step 7 of 7')
  })

  it('groups one accessible language switcher with the topbar bell and mirrors navigation for RTL', () => {
    const data = {
      locale: 'en' as const, balance: zeroBalance, counts: { trackedOrderCount: 0, withdrawalCount: 0 },
      destination: { code: 'DZ', confirmed: true, providerSupported: true }, estimatedEarningsUsd: '0',
    }
    const en = renderCustomerAppPage('/app/balance', 'en', data, false, 5)
    const ar = renderCustomerAppPage('/app/balance', 'ar', { ...data, locale: 'ar' }, false, 5)
    const css = readFileSync('site/src/styles.css', 'utf8')
    for (const html of [en, ar]) {
      expect(html.match(/class="customer-notification-bell/g)).toHaveLength(1)
      expect(html.match(/data-locale-form/g)).toHaveLength(1)
      expect(html).toMatch(/customer-notification-bell[\s\S]*customer-language-control/)
      expect(html).toContain('href="/app/notifications"')
      expect(html).not.toMatch(/class="customer-nav-link[^>]*href="\/app\/notifications"/)
      expect(html).toContain('data-customer-mobile-close')
    }
    expect(en).toContain('aria-label="Notifications, 5 unread notifications"')
    expect(en).toContain('aria-label="Change language"')
    expect(en).toContain('<option value="en" selected>English</option>')
    expect(ar).toContain('aria-label="الإشعارات, 5 من الإشعارات غير المقروءة"')
    expect(ar).toContain('aria-label="تغيير اللغة"')
    expect(ar).toContain('<option value="ar" selected>العربية</option>')
    const account = renderCustomerAppPage('/app/account', 'en', data)
    expect(account.match(/data-locale-form/g)).toHaveLength(1)
    expect(account).not.toContain('customer-account-language')
    expect(css).toContain('[dir="rtl"] .customer-layout { grid-template-columns: 78px minmax(0, 1fr); }')
    expect(css).toContain('[dir="rtl"] .customer-layout.is-expanded { grid-template-columns: 250px minmax(0, 1fr); }')
    expect(css).toContain('[dir="rtl"] .customer-sidebar { grid-column: 1; }')
    expect(css).toContain('inset-inline-start: 0')
    expect(css).toContain('[dir="rtl"] .customer-mobile-nav')
    expect(css).toContain('.customer-language-control')
    expect(css).toContain('.customer-language-glyph { display: none; }')
  })

  it('renders passive RTL notification history without delivery internals', () => {
    const html=renderCustomerAppPage('/app/notifications','ar',{items:[{eventType:'cashback_available',title:'الكاش باك متاح',body:'أصبح الكاش باك متاحًا للسحب الآن.\n0.075 USD',createdAt:'2026-10-13T12:00:00.000Z',ctaPath:'/app/cashback',amount:'0.075',currency:'USD'}],page:1,totalPages:1,total:1})
    expect(html).toContain('lang="ar" dir="rtl"')
    expect(html).toContain('0.075 USD')
    expect(html).toContain('href="/app/cashback"')
    expect(html).not.toMatch(/attempt_count|dedupe_key|last_error|payout_destination/i)
  })

  it('renders a clean notification empty state and bounded pagination links', () => {
    const empty=renderCustomerAppPage('/app/notifications','en',{items:[],page:1,totalPages:1,total:0})
    expect(empty).toContain('No notifications yet.')
    const paged=renderCustomerAppPage('/app/notifications','fr',{items:[],page:2,totalPages:3,total:21})
    expect(paged).toContain('/app/notifications?page=1')
    expect(paged).toContain('/app/notifications?page=3')
  })

  it('does not force provider linking during onboarding', () => {
    const ar = renderIdentityDecision('ar')
    const en = renderIdentityDecision('en')
    const fr = renderIdentityDecision('fr')
    for (const html of [ar, en, fr]) {
      expect(html).toContain('customer-loader')
      expect(html).not.toContain('data-identity-decision')
    }
    expect(renderIdentityDecision('en', true)).toContain('different Cashly accounts')
    expect(renderIdentityDecision('en', false, true)).toContain('currently blocked')
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain("body: JSON.stringify({ action: 'create_new' })")
    expect(source).toContain('countryOnboardingLocation(')
  })

  it.each(['/auth/identity/decision', '/auth/identity/telegram-decision'])('continues %s without a Telegram-link choice', async (pathname) => {
    const assign = vi.fn()
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => input === '/auth/identity/pending'
      ? Response.json({ locale: 'en' })
      : Response.json({ location: '/auth/onboarding/country', accountCreated: true }))
    vi.stubGlobal('location', { pathname, search: '', origin: 'https://cash-ly.com', assign })
    vi.stubGlobal('document', { cookie: '__Host-cashly_pending_csrf=test-token', documentElement: { lang: '', dir: '' } })
    vi.stubGlobal('fetch', fetcher)
    try {
      const root = { innerHTML: '' } as HTMLElement
      await initializeIdentityDecision(root)
      expect(root.innerHTML).toContain('customer-loader')
      expect(root.innerHTML).not.toContain('Telegram account')
      expect(fetcher).toHaveBeenCalledTimes(2)
      expect(fetcher.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ action: 'create_new' }))
      expect(assign).toHaveBeenCalledWith('https://cash-ly.com/auth/onboarding/country')
    } finally { vi.unstubAllGlobals() }
  })

  it('does not create an account when pending authentication fails', async () => {
    const fetcher = vi.fn(async () => { throw new Error('auth unavailable') })
    vi.stubGlobal('location', { pathname: '/auth/identity/decision', search: '', origin: 'https://cash-ly.com' })
    vi.stubGlobal('document', { cookie: '__Host-cashly_pending_csrf=test-token', documentElement: { lang: '', dir: '' } })
    vi.stubGlobal('fetch', fetcher)
    try {
      const root = { innerHTML: '' } as HTMLElement
      await initializeIdentityDecision(root)
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(root.innerHTML).toContain('identity-conflict')
    } finally { vi.unstubAllGlobals() }
  })

  it('shows connected sign-in methods without exposing provider subjects or internal IDs', () => {
    const html = renderCustomerAppPage('/app/account', 'en', {
      locale: 'en', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance,
      destination: { code: 'DZ', confirmed: true, providerSupported: true },
      signInMethods: { telegram: true, google: false },
    })
    expect(html).toContain('Sign-in methods')
    expect(html).toContain('ways to sign in to the SAME Cashly account')
    expect(html).toContain('Google')
    expect(html).toContain('Connect')
    expect(html).toContain('Telegram')
    expect(html).toContain('Connected')
    expect(html).not.toMatch(/provider_subject|telegram_user_id|user_id/i)
  })

  it('renders one canonical localized destination selector with Algeria first', () => {
    const html = renderCustomerAppPage('/app/account', 'en', {
      locale: 'en', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance,
      destination: { code: 'FR', confirmed: true, providerSupported: true },
    })
    expect(html).toContain('data-country-form')
    expect(html.indexOf('value="DZ"')).toBeLessThan(html.indexOf('value="FR"'))
    expect(html).toContain('value="FR" selected')
    expect(html).toContain('Shopping and delivery destination')
    expect(html).toContain('nationality, residence, or language')
  })

  it.each([
    ['ar', 'rtl', 'اختر بلد التسوق', 'نستخدم بلدك لإنشاء روابط كاش باك مناسبة لوجهتك على AliExpress.', 'تأكيد البلد والمتابعة'],
    ['en', 'ltr', 'Choose your shopping country', 'We use your country to create cashback links for the correct AliExpress destination.', 'Confirm country and continue'],
    ['fr', 'ltr', 'Choisissez votre pays d’achat', 'Nous utilisons votre pays pour créer des liens cashback adaptés à votre destination AliExpress.', 'Confirmer le pays et continuer'],
  ] as const)('renders dedicated %s country onboarding without the Account shell', (locale, direction, title, description, action) => {
    const html = renderCountryOnboarding(locale, 'DZ')
    expect(countryOnboardingRoute).toBe('/auth/onboarding/country')
    expect(html).toContain(`lang="${locale}" dir="${direction}"`)
    expect(html).toContain(title)
    expect(html).toContain(description)
    expect(html).toContain(action)
    expect(html).toContain('value="DZ" selected')
    expect(html.match(/<option /g)).toHaveLength(37)
    expect(html).not.toContain('customer-sidebar')
    expect(html).not.toContain('customer-account-grid')
  })

  it('preserves only allowlisted same-origin app return destinations', () => {
    expect(safeCountryOnboardingReturn('/app/shop/')).toBe('/app/shop/')
    expect(safeCountryOnboardingReturn('/app/orders/?page=2')).toBe('/app/orders/?page=2')
    expect(safeCountryOnboardingReturn('/app')).toBe('/app/')
    for (const unsafe of [null, 'https://evil.example/app', '//evil.example/app', 'javascript:alert(1)', '/auth/identity/decision', '/app/unknown', '/app/shop/#escape', '/app\\shop']) {
      expect(safeCountryOnboardingReturn(unsafe)).toBe('/app/')
    }
  })

  it('gates every unconfirmed app route to dedicated onboarding and leaves Account as settings', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    const entrypoint = readFileSync('site/src/main.ts', 'utf8')
    expect(source).not.toContain('/app/account?onboarding=country')
    for (const route of ['/app/', '/app/shop/', '/app/orders/', '/app/orders/add/', '/app/cashback/', '/app/withdrawals/']) {
      expect(countryOnboardingLocation(false, route)).toBe(`${countryOnboardingRoute}?return_to=${encodeURIComponent(route)}`)
    }
    expect(countryOnboardingLocation(true, '/app/shop/')).toBeNull()
    expect(entrypoint).toContain("location.pathname === '/auth/onboarding/country'")
    expect(renderCustomerAppPage('/app/account', 'en', {
      locale: 'en', counts: { trackedOrderCount: 0, withdrawalCount: 0 }, cashback: zeroBalance,
      destination: { code: 'DZ', confirmed: true, providerSupported: true },
    })).toContain('Your account')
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

  it('renders one expandable parent row with all customer-friendly child outcomes', () => {
    const html = renderCustomerAppPage('/app/orders', 'en', {
      items: [{
        merchant: 'AliExpress', reference: '3076988276117995', date: '08 Oct 2026', status: 'mixed',
        items: [
          { status: 'available', amountUsd: '1.50' },
          { status: 'waiting_for_funding', amountUsd: '2.00' },
          { status: 'not_eligible' },
        ],
        summary: { availableUsd: '1.50', confirmedPendingUsd: '2.00' },
      }],
      page: 1, totalPages: 1, total: 1,
    })
    expect(html.match(/class="customer-order-group customer-neon-card"/g)).toHaveLength(1)
    expect(html.match(/class="customer-order-item-name"/g)).toHaveLength(3)
    expect(html).toContain('Available cashback')
    expect(html).toContain('$1.50')
    expect(html).toContain('Confirmed pending cashback')
    expect(html).toContain('$2.00')
    expect(html).toContain('Mixed')
    expect(html).toContain('3076988276117995')
    expect(html).not.toContain('••••')
    expect(html).toContain('View details')
    expect(html).toContain('Cashback items in this order')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-order-details hidden')
    expect(html).not.toMatch(/sub_order_id|affiliate_orders|cashback_items|awaiting_order|reserved_for_withdrawal/)
  })

  it('shows a waiting parent with no children without fabricating a zero amount', () => {
    const html = renderCustomerAppPage('/app/orders', 'en', {
      items: [{ merchant: 'AliExpress', reference: '3076988276119876', date: '08 Oct 2026', status: 'awaiting_order', items: [], summary: {} }],
      page: 1, totalPages: 1, total: 1,
    })
    expect(html).toContain('Waiting for this order’s details to update.')
    expect(html).not.toContain('$0.00')
  })

  it.each([
    ['ar', 'lang="ar" dir="rtl"', 'عرض التفاصيل', 'عناصر الكاش باك في هذا الطلب'],
    ['en', 'lang="en" dir="ltr"', 'View details', 'Cashback items in this order'],
    ['fr', 'lang="fr" dir="ltr"', 'Voir les détails', 'Éléments cashback de cette commande'],
  ] as const)('localizes the %s parent table and child expansion', (locale, direction, viewDetails, itemsTitle) => {
    const html = renderCustomerAppPage('/app/orders', locale, {
      items: [{ merchant: 'AliExpress', reference: '3076988276111234', date: '08 Oct 2026', status: 'tracking', items: [{ status: 'tracking' }], summary: {} }],
      page: 1, totalPages: 1, total: 1,
    })
    expect(html).toContain(direction)
    expect(html).toContain(viewDetails)
    expect(html).toContain(itemsTitle)
    expect(html).toContain(appText(locale, 'amountNotConfirmed'))
  })

  it.each(['ar', 'en', 'fr'] as const)('shows the exact %s provisional estimate separately from confirmed money', (locale) => {
    const html = renderCustomerAppPage('/app/orders', locale, {
      items: [{
        merchant: 'AliExpress', reference: '3076988276117995', date: '08 Oct 2026', status: 'tracking',
        items: [{ status: 'tracking', estimatedAmountUsd: '0.075' }],
        summary: { estimatedUsd: '0.075' },
      }],
      page: 1, totalPages: 1, total: 1,
    })
    expect(html).toContain(appText(locale, 'estimatedCashbackTitle'))
    expect(html).toContain(appText(locale, 'estimatedCashbackBody'))
    expect(html.match(/class="customer-order-estimate"/g)).toHaveLength(1)
    expect(html).toContain(appText(locale, 'estimatedEarning'))
    expect(html).toContain('$0.08')
    expect(html).not.toContain('$7.50')
    expect(html).toContain('customer-order-estimate')
    expect(html).not.toContain('sub_order_id')
  })

  it('removes provider amount from customer orders and shows no invented estimate for an awaiting order', () => {
    const html = renderCustomerAppPage('/app/orders', 'en', {
      items: [{ merchant: 'AliExpress', reference: '3076988276119876', date: '08 Oct 2026', status: 'awaiting_order', items: [], summary: {} }],
      page: 1, totalPages: 1, total: 1,
    })
    expect(html).not.toContain('AliExpress reported amount')
    expect(html).toContain('Estimated cashback')
    expect(html).not.toMatch(/\$0\.00|\$7\.50/)
  })

  it.each([
    ['ar', 'الكاش باك التقديري', 'تقدير أولي من طلباتك'],
    ['en', 'Estimated earnings', 'An early order estimate'],
    ['fr', 'Cashback estimé', 'Estimation provisoire'],
  ] as const)('renders the exact provisional dashboard card in %s', (locale, title, note) => {
    const html = renderCustomerAppPage('/app/balance', locale, {
      locale, balance: zeroBalance, counts: { trackedOrderCount: 1, withdrawalCount: 0 },
      estimatedEarningsUsd: '0.075',
    })
    expect(html).toContain(title)
    expect(html).toContain(note)
    expect(html).toContain('$0.08')
    expect(html).toContain('customer-tone-emerald')
    expect(html).toContain('customer-metric-note')
  })

  it('renders a real zero aggregate without fabricating per-order zero values', () => {
    const dashboard = renderCustomerAppPage('/app/balance', 'en', {
      locale: 'en', balance: zeroBalance, counts: { trackedOrderCount: 0, withdrawalCount: 0 },
      estimatedEarningsUsd: '0',
    })
    expect(dashboard).toContain('$0.00')
    expect(dashboard).toContain('not confirmed or withdrawable')
  })

  it('uses the approved semantic status colors for the customer order lifecycle', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toMatch(/\.customer-status-awaiting_order\s*\{[^}]*#ffd889/)
    expect(css).toMatch(/\.customer-status-waiting_for_funding\s*\{[^}]*#e0c5ff/)
    expect(css).toMatch(/\.customer-status-available, \.customer-status-paid\s*\{[^}]*#8fffc8/)
    expect(css).toMatch(/\.customer-status-not_eligible[^\{]*\{[^}]*#ff9aad/)
    expect(css).toMatch(/\.customer-status-reversed[^\{]*\{[^}]*#ffb092/)
  })

  it('keeps full parent IDs with identical suffixes distinguishable and mobile-safe', () => {
    const html = renderCustomerAppPage('/app/orders', 'en', {
      items: [
        { merchant: 'AliExpress', reference: '3076988276117995', date: '08 Oct 2026', status: 'tracking', items: [], summary: {} },
        { merchant: 'AliExpress', reference: '9999999999997995', date: '08 Oct 2026', status: 'tracking', items: [], summary: {} },
      ],
      page: 1, totalPages: 1, total: 2,
    })
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(html).toContain('3076988276117995')
    expect(html).toContain('9999999999997995')
    expect(css).toContain('overflow-wrap: anywhere')
  })

  it('renders website-native shopping, withdrawal, support, and language action surfaces', () => {
    const dashboard = renderCustomerAppPage('/app', 'en', homeData)
    const shop = renderCustomerAppPage('/app/shop', 'en', {})
    const withdrawals = renderCustomerAppPage('/app/withdrawals', 'en', { locale: 'en', items: [], options: { availableUsd: '5.00', minimumUsd: '5.00', canRequest: true, remainingUsd: '0', methods: [{ id: 1, code: 'usdt', displayName: 'USDT', payoutCurrency: 'USDT', minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'usdt_wallet', customerInstructions: 'Network and wallet', fields: usdtFields }] } })
    const support = renderCustomerAppPage('/app/support', 'fr', { items: [] })
    expect(dashboard).toContain('data-shop-form')
    expect(shop).toContain('data-shop-form')
    expect(withdrawals).toContain('data-withdraw-form')
    expect(withdrawals).not.toContain('name="amount"')
    expect(support).toContain('Assistance sur Telegram')
    expect(support).not.toContain('data-support-create')
  })

  it.each(['ar','en','fr'] as const)('renders %s withdrawal fields from the server configuration without fixed English help', locale => {
    const fields = usdtFields.map((field, index) => ({ ...field,
      order: index === 0 ? 20 : 10,
      label: `${locale}-label-${field.key}`,
      help: `${locale}-help-${field.key}`,
    }))
    const html = renderCustomerAppPage('/app/withdrawals', locale, { items: [], options: {
      availableUsd: '5.00', minimumUsd: '5.00', canRequest: true, remainingUsd: '0',
      methods: [{ id: 1, code: 'usdt', displayName: `${locale}-name`, customerInstructions: `${locale}-instructions`, payoutCurrency: 'USDT', minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'usdt_wallet', fields }],
    } })
    expect(html).toContain(`${locale}-name`)
    expect(html).toContain(`${locale}-instructions`)
    expect(html).toContain(`${locale}-help-walletAddress`)
    expect(html.indexOf('data-destination="walletAddress"')).toBeLessThan(html.indexOf('data-destination="walletNetwork"'))
    expect(html).not.toContain('Network and wallet')
  })

  it.each(['ar','en','fr'] as const)('renders %s manual payout fields and select options from customer-safe configuration', locale => {
    const html = renderCustomerAppPage('/app/withdrawals', locale, { items: [], options: {
      availableUsd: '5.00', minimumUsd: '5.00', canRequest: true, remainingUsd: '0',
      methods: [{ id: 3, code: 'manual_postal', displayName: `${locale}-postal`,
        customerInstructions: `${locale}-postal-instructions`, payoutCurrency: 'DZD',
        minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'manual_payout',
        fields: [
          { key: 'accountNumber', label: `${locale}-number`, help: `${locale}-number-help`,
            order: 20, required: true, inputType: 'number', maxLength: 64 },
          { key: 'branch', label: `${locale}-branch`, help: `${locale}-branch-help`,
            order: 10, required: false, inputType: 'select', maxLength: 32,
            options: [{ value: 'north', label: `${locale}-north` }, { value: 'south', label: `${locale}-south` }] },
        ] }],
    } })
    expect(html).toContain(`${locale}-postal-instructions`)
    expect(html).toContain(`${locale}-number-help`)
    expect(html).toContain(`${locale}-north`)
    expect(html.indexOf('data-destination="branch"')).toBeLessThan(html.indexOf('data-destination="accountNumber"'))
    expect(html).not.toContain('Provide the wallet network')
  })

  it.each(['ar', 'en', 'fr'] as const)('renders the %s Add Order flow and tracking guidance', (locale) => {
    const addOrder = renderCustomerAppPage('/app/orders/add', locale, {})
    const shop = renderCustomerAppPage('/app/shop', locale, {})
    expect(addOrder).toContain('data-order-claim-form')
    expect(addOrder).toContain('name="orderId"')
    expect(addOrder).toContain('pattern="[0-9]{10,30}"')
    expect(addOrder).not.toMatch(/name="userId"|parseInt|Number\(/)
    expect(shop).toContain('customer-tracking-warning')
    expect(shop.match(/customer-eligibility-notice/g)).toHaveLength(1)
    expect(shop.indexOf('customer-eligibility-notice')).toBeLessThan(shop.indexOf('customer-tracking-warning'))
    expect(shop).toContain(locale === 'ar'
      ? 'ملاحظة حول أهلية الكاش باك'
      : locale === 'fr'
        ? 'Éligibilité au cashback'
        : 'Cashback eligibility')
    expect(shop).toContain(locale === 'ar'
      ? 'قد لا تكون بعض المنتجات أو العروض مؤهلة للكاش باك'
      : locale === 'fr'
        ? 'Certains produits ou certaines offres peuvent ne pas être éligibles au cashback'
        : 'Some products or offers may not be eligible for cashback')
    expect(shop).toContain(locale === 'ar' ? 'إذا تعذّرت متابعة الطلب' : locale === 'fr' ? 'Si la commande ne peut pas être suivie' : 'If the order cannot be followed')
    expect(shop).toContain('href="/app/orders/add/"')
    expect(shop).toContain(locale === 'ar'
      ? 'ابدأ بإنشاء رابط الكاش باك'
      : locale === 'fr'
        ? 'Commencez par créer votre lien cashback'
        : 'Start by creating your cashback link')
    expect(shop).toContain(locale === 'ar'
      ? 'اشتريت بالفعل؟ أضف رقم المرجع'
      : locale === 'fr'
        ? 'Achat déjà effectué ? Ajouter le numéro de référence'
        : 'Already purchased? Add Ref. Number')
  })

  it.each([
    ['ar', 'rtl', 'جاري إنشاء الرابط...', 'إنشاء رابط الكاش باك'],
    ['en', 'ltr', 'Generating link...', 'Create cashback link'],
    ['fr', 'ltr', 'Création du lien...', 'Créer le lien cashback'],
  ] as const)('shows and restores the %s shop loading state', async (locale, direction, loadingLabel, normalLabel) => {
    let resolveRequest!: (response: Response) => void
    const request = vi.fn(() => new Promise<Response>((resolve) => { resolveRequest = resolve }))
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    const label = { textContent: normalLabel } as HTMLElement
    const result = { innerHTML: '', textContent: '' } as HTMLElement
    const feedback = { textContent: '' } as HTMLElement
    const popup = { hidden: true } as HTMLElement
    const dialog = { focus: vi.fn() } as unknown as HTMLElement
    const pending = submitCustomerShopLink({
      form, submit, label, result, feedback, popup, dialog, locale, request, productUrl: 'https://www.aliexpress.com/item/100500.html',
    })
    expect(label.textContent).toBe(loadingLabel)
    expect(submit.disabled).toBe(true)
    expect(form.setAttribute).toHaveBeenCalledWith('aria-busy', 'true')
    expect(renderCustomerAppPage('/app/shop', locale, {})).toContain(`lang="${locale}" dir="${direction}"`)
    resolveRequest(Response.json({ offers: [] }))
    await pending
    expect(label.textContent).toBe(normalLabel)
    expect(submit.disabled).toBe(false)
    expect(form.setAttribute).toHaveBeenLastCalledWith('aria-busy', 'false')
  })

  it('prevents duplicate shop requests and restores the button after success or failure', async () => {
    let resolveRequest!: (response: Response) => void
    const request = vi.fn(() => new Promise<Response>((resolve) => { resolveRequest = resolve }))
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    const label = { textContent: 'Create cashback link' } as HTMLElement
    const result = { innerHTML: '', textContent: '' } as HTMLElement
    const feedback = { textContent: '' } as HTMLElement
    const popup = { hidden: true } as HTMLElement
    const dialog = { focus: vi.fn() } as unknown as HTMLElement
    const input = { form, submit, label, result, feedback, popup, dialog, locale: 'en' as const, request, productUrl: 'https://www.aliexpress.com/item/100500.html' }
    const first = submitCustomerShopLink(input)
    await expect(submitCustomerShopLink(input)).resolves.toBe(false)
    expect(request).toHaveBeenCalledOnce()
    resolveRequest(Response.json({ offers: [{ key: 'standard', label: 'Standard offer', url: 'https://www.aliexpress.com/item/100500.html?very-long-safe-query=' + 'a'.repeat(400) }] }))
    await expect(first).resolves.toBe(true)
    expect(result.innerHTML).toContain('customer-shop-offer')
    expect(popup.hidden).toBe(false)
    expect(dialog.focus).toHaveBeenCalledOnce()
    expect(submit.disabled).toBe(false)

    const failureRequest = vi.fn(async () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }))
    await submitCustomerShopLink({ ...input, request: failureRequest })
    expect(feedback.textContent).toBe('We could not complete that action. Check the details and try again.')
    expect(popup.hidden).toBe(true)
    expect(submit.disabled).toBe(false)
    expect(form.dataset.submitting).toBe('false')
  })

  it('keeps home shopping results inline without opening a dialog', async () => {
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    const result = { innerHTML: '' } as HTMLElement
    const generated = vi.fn()
    await submitCustomerShopLink({ form, submit, label: { textContent: '' } as HTMLElement,
      result, feedback: { textContent: '' } as HTMLElement, locale: 'en', productUrl: 'https://www.aliexpress.com/item/1.html',
      request: async () => Response.json({ offers: [{ key: 'standard', label: 'Offer', url: 'https://s.click.aliexpress.com/e/_safe' }],
        indicativePriceUsd: '20.00', estimatedCashbackUsd: '1.40' }),
      onGenerated: generated })
    expect(result.innerHTML).toContain('customer-shop-offer')
    expect(result.innerHTML).toContain('~$1.40')
    expect(generated).toHaveBeenCalledOnce()
  })

  it('tracks one usable shop-link result per successful generation, never invalid or failed results', async () => {
    const events = vi.fn()
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    const result = { innerHTML: '' } as HTMLElement
    const popup = { hidden: true } as HTMLElement
    const input = { form, submit, label: { textContent: '' } as HTMLElement, result,
      feedback: { textContent: '' } as HTMLElement, popup, dialog: { focus: vi.fn() } as unknown as HTMLElement,
      locale: 'en' as const, productUrl: 'https://www.aliexpress.com/item/100500.html', onGenerated: events }
    const valid = () => Response.json({ offers: [{ key: 'standard', label: 'Offer', url: 'https://www.aliexpress.com/item/1.html' }] })
    let resolve!: (response: Response) => void
    const request = vi.fn(() => new Promise<Response>((done) => { resolve = done }))
    const first = submitCustomerShopLink({ ...input, request })
    expect(await submitCustomerShopLink({ ...input, request })).toBe(false)
    resolve(valid())
    await first
    expect(events).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
    // Reopening an existing result is not another generation action.
    popup.hidden = false
    expect(events).toHaveBeenCalledTimes(1)
    await submitCustomerShopLink({ ...input, request: async () => Response.json({ error: 'invalid_link' }, { status: 422 }) })
    await submitCustomerShopLink({ ...input, request: async () => Response.json({ error: 'unavailable' }, { status: 503 }) })
    await submitCustomerShopLink({ ...input, request: async () => { throw new Error('provider unavailable') } })
    await submitCustomerShopLink({ ...input, request: async () => Response.json({ offers: [] }) })
    expect(events).toHaveBeenCalledTimes(1)
    await submitCustomerShopLink({ ...input, request: async () => valid() })
    expect(events).toHaveBeenCalledTimes(2)
  })

  it('tracks only a newly persisted Ref, never duplicate, invalid, failed, or displayed references', async () => {
    const events = vi.fn()
    const button = { disabled: false } as HTMLButtonElement
    const form = { dataset: {}, hidden: false, querySelector: vi.fn(() => button) } as unknown as HTMLFormElement
    const result = { innerHTML: '', textContent: '' } as HTMLElement
    const orderId = '12345678901234567890'
    const input = { form, result, orderId, locale: 'en' as const, onCreated: events }
    let resolve!: (response: Response) => void
    const request = vi.fn(() => new Promise<Response>((done) => { resolve = done }))
    const first = submitCustomerOrderReference({ ...input, request })
    expect(await submitCustomerOrderReference({ ...input, request })).toBe(false)
    resolve(Response.json({ claimCreated: true, claimStatus: 'awaiting_order' }, { status: 201 }))
    await first
    expect(events).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('/api/customer/orders', { orderId })
    expect(await submitCustomerOrderReference({ ...input, request })).toBe(false) // success view/rerender
    expect(events).toHaveBeenCalledTimes(1)
    form.hidden = false; form.dataset.submitting = 'false'
    for (const response of [
      Response.json({ error: 'invalid_order_id' }, { status: 422 }),
      Response.json({ error: 'already_claimed' }, { status: 409 }),
      Response.json({ error: 'unavailable' }, { status: 503 }),
      Response.json({ claimCreated: false, claimStatus: 'pending' }, { status: 200 }),
    ]) {
      form.hidden = false; form.dataset.submitting = 'false' // A fresh Add Ref form/action.
      await submitCustomerOrderReference({ ...input, request: async () => response })
    }
    expect(events).toHaveBeenCalledTimes(1)
    form.hidden = false; form.dataset.submitting = 'false'
    await submitCustomerOrderReference({ ...input, request: async () => { throw new Error('backend unavailable') } })
    expect(events).toHaveBeenCalledTimes(1)
    form.hidden = false; form.dataset.submitting = 'false'
    await submitCustomerOrderReference({ ...input, orderId: '22345678901234567890',
      request: async () => Response.json({ claimCreated: true, claimStatus: 'awaiting_order' }, { status: 201 }) })
    expect(events).toHaveBeenCalledTimes(2)
    expect(events.mock.calls).toEqual([[], []]) // No Ref Number reaches Meta callback.
  })

  it('resumes a pending Ref only after server-confirmed authenticated creation, with one Meta event', async () => {
    const result = { innerHTML: '', textContent: '' } as HTMLElement
    const events = vi.fn()
    const request = vi.fn(async () => Response.json({ claimCreated: true }, { status: 201 }))
    expect(await resumePendingOrderHandoff({ locale: 'en', result, request, onCreated: events })).toBe(true)
    expect(request).toHaveBeenCalledWith('/api/customer/order-handoff/resume', {})
    expect(result.innerHTML).toContain('/app/orders')
    expect(events).toHaveBeenCalledOnce()
    expect(events.mock.calls).toEqual([[]])
    expect(await resumePendingOrderHandoff({ locale: 'en', result, request: async () => new Response(null, { status: 204 }), onCreated: events })).toBe(false)
    expect(await resumePendingOrderHandoff({ locale: 'en', result, request: async () => Response.json({ claimCreated: false }, { status: 200 }), onCreated: events })).toBe(true)
    expect(await resumePendingOrderHandoff({ locale: 'en', result, request: async () => Response.json({ error: 'expired' }, { status: 410 }), onCreated: events })).toBe(true)
    expect(events).toHaveBeenCalledOnce()
  })

  it('opens a compact popup with stacked links, copy/open controls, and one neon Add Order CTA last', () => {
    const shop = renderCustomerAppPage('/app/shop', 'en', {})
    const offers = renderShopOffers('en', [
      { key: 'one', label: 'Offer one', url: 'https://www.aliexpress.com/item/1.html' },
      { key: 'two', label: 'Offer two', url: 'https://sale.aliexpress.com/item/2.html' },
      { key: 'three', label: 'Offer ' + 'x'.repeat(300), url: 'https://www.aliexpress.com/item/3.html' },
    ])
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(offers.match(/class="customer-shop-offer"/g)).toHaveLength(3)
    expect(shop).toContain('</aside></div><div class="customer-result customer-shop-feedback"')
    expect(shop).toContain('data-shop-popup')
    expect(shop).toContain('class="customer-shop-dialog-backdrop"')
    expect(shop).toContain('role="dialog" aria-modal="true"')
    expect(shop).toContain('tabindex="-1"')
    expect(shop).toContain('data-shop-popup-close')
    expect(shop.indexOf('data-shop-result')).toBeLessThan(shop.indexOf('customer-order-shortcut--neon'))
    expect(shop.match(/customer-order-shortcut--neon/g)).toHaveLength(1)
    expect(shop).toContain('customer-order-shortcut--neon" href="/app/orders/add/"')
    expect(offers.match(/data-copy-shop-url/g)).toHaveLength(3)
    expect(offers.match(/target="_blank"/g)).toHaveLength(3)
    expect(css).toContain('.customer-shop-offers { display: grid; grid-template-columns: minmax(0, 1fr)')
    expect(css).toContain('.customer-shop-popup { position: relative; display: grid; width: min(100%, 720px)')
    expect(css).toContain('.customer-shop-dialog-backdrop { position: fixed;')
    expect(css).toContain('place-items: center')
    expect(css).toContain('max-height: calc(100dvh - 40px)')
    expect(css).toContain('overflow-y: auto')
    expect(css).toContain('text-overflow: ellipsis')
    expect(css).toContain('.customer-order-shortcut--neon')
  })

  it.each([
    ['ar', 'لقد أرسلت عدداً كبيراً من الطلبات خلال فترة قصيرة. يُرجى الانتظار قليلاً ثم المحاولة مجدداً.'],
    ['en', 'Too many requests were sent in a short period. Please wait a moment and try again.'],
    ['fr', 'Trop de requêtes ont été envoyées en peu de temps. Veuillez patienter un moment puis réessayer.'],
  ] as const)('shows the localized %s 429 and restores loading without clearing input', async (locale, message) => {
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    const label = { textContent: '' } as HTMLElement
    const feedback = { textContent: '' } as HTMLElement
    const popup = { hidden: true } as HTMLElement
    const productUrl = 'https://www.aliexpress.com/item/100500.html'
    const request = vi.fn(async () => Response.json({ error: 'rate_limited' }, { status: 429 }))
    await submitCustomerShopLink({
      form, submit, label, result: { innerHTML: '' } as HTMLElement, feedback, popup,
      dialog: { focus: vi.fn() } as unknown as HTMLElement, locale, request, productUrl,
    })
    expect(feedback.textContent).toBe(message)
    expect(appText(locale, 'rateLimited')).toBe(message)
    expect(request).toHaveBeenCalledWith('/api/customer/shop', { productUrl })
    expect(submit.disabled).toBe(false)
    expect(form.dataset.submitting).toBe('false')
    expect(popup.hidden).toBe(true)
  })

  it.each([
    ['ar', 'هذه الخدمة متوقفة مؤقتاً. يُرجى المحاولة مرة أخرى لاحقاً.'],
    ['en', 'This service is temporarily unavailable. Please try again later.'],
    ['fr', 'Ce service est temporairement indisponible. Veuillez réessayer plus tard.'],
  ] as const)('shows the localized %s feature-disabled response and preserves Shop input', async (locale, message) => {
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    const feedback = { textContent: '' } as HTMLElement
    const popup = { hidden: true } as HTMLElement
    const productUrl = 'https://www.aliexpress.com/item/100500.html'
    const request = vi.fn(async () => Response.json({ error: 'feature_temporarily_unavailable' }, { status: 503 }))
    await submitCustomerShopLink({
      form, submit, label: { textContent: '' } as HTMLElement,
      result: { innerHTML: '' } as HTMLElement, feedback, popup,
      dialog: { focus: vi.fn() } as unknown as HTMLElement, locale, request, productUrl,
    })
    expect(feedback.textContent).toBe(message)
    expect(featureUnavailableText(locale)).toBe(message)
    expect(request).toHaveBeenCalledWith('/api/customer/shop', { productUrl })
    expect(submit.disabled).toBe(false)
    expect(form.dataset.submitting).toBe('false')
    expect(popup.hidden).toBe(true)
  })

  it('closes only the generated-link popup and allows a later success to reopen it', async () => {
    const popup = { hidden: false } as HTMLElement
    const returnFocus = { focus: vi.fn() }
    closeShopResultPopup(popup, returnFocus)
    expect(popup.hidden).toBe(true)
    expect(returnFocus.focus).toHaveBeenCalledOnce()
    const request = vi.fn(async () => Response.json({ offers: [{ key: 'standard', label: 'Offer', url: 'https://www.aliexpress.com/item/1.html' }] }))
    const form = { dataset: {}, setAttribute: vi.fn() } as unknown as HTMLFormElement
    const submit = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() } } as unknown as HTMLButtonElement
    await submitCustomerShopLink({
      form, submit, label: { textContent: '' } as HTMLElement,
      result: { innerHTML: '' } as HTMLElement,
      feedback: { textContent: '' } as HTMLElement,
      popup, dialog: { focus: vi.fn() } as unknown as HTMLElement,
      locale: 'en', request, productUrl: 'https://www.aliexpress.com/item/1.html',
    })
    expect(popup.hidden).toBe(false)
    expect(request).toHaveBeenCalledOnce()
  })

  it('supports Escape dismissal without changing generated data or issuing a request', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain("if (event.key !== 'Escape') return")
    expect(source).toContain('closeShopResultPopup(event.currentTarget as HTMLElement, submit ?? undefined)')
    expect(source).not.toContain('scrollIntoView')
  })

  it('contains no public-data query or client customer authority and has no customer support polling', () => {
    const source = [
      readFileSync('site/src/customer-app.ts', 'utf8'),
      readFileSync('site/src/main.ts', 'utf8'),
    ].join('\n')
    expect(source).not.toMatch(/DATABASE_URL|createDatabase|drizzle|neon\(/)
    expect(source).not.toMatch(/user_id|telegram_id|provider_subject/i)
    expect(source.match(/setInterval/g)).toHaveLength(1) // Only visible-tab carousel autoplay.
    expect(source).not.toContain('/api/customer/support')
    expect(source).not.toContain('stopCustomerSupportPolling')
    expect(source).toContain("postCustomerJson('/api/customer/country'")
    expect(source).toContain("fetch('/api/me'")
    expect(source).toContain("method: 'POST'")
    expect(source).toContain("'/auth/logout'")
  })

  it('locks withdrawal submission and reuses one request key across safe retries', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain("form.dataset.submitting === 'true'")
    expect(source).toContain('form.dataset.idempotencyKey ?? crypto.randomUUID()')
    expect(source).toContain('if (!successful && submit) submit.disabled = false')
    expect(source).toContain('methodLabel')
  })

  it.each([
    ['ar', 'rtl', 'ملاحظة حول سعر صرف فليكسي', 'السوق الموازية'],
    ['en', 'ltr', 'Flexy exchange rate', 'parallel-market exchange rate'],
    ['fr', 'ltr', 'Taux de change Flexy', 'marché parallèle'],
  ] as const)('renders one contextual %s Flexy rate notice without changing withdrawal amounts', (locale, direction, title, rateTerm) => {
    const html = renderCustomerAppPage('/app/withdrawals', locale, {
      locale,
      items: [],
      options: {
        availableUsd: '9007199254740993.01', minimumUsd: '5.00', canRequest: true, remainingUsd: '0',
        methods: [
          { id: 1, code: 'usdt', displayName: 'USDT', payoutCurrency: 'USDT', minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'usdt_wallet', customerInstructions: 'Network and wallet', fields: usdtFields },
          { id: 2, code: 'flexy', displayName: 'FLEXY', payoutCurrency: 'DZD', minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'mobile_topup', customerInstructions: 'Phone and operator', fields: mobileFields },
          { id: 3, code: 'flexy_backup', displayName: 'FLEXY 2', payoutCurrency: 'DZD', minimumAllocationUsd: '5', maximumAllocationUsd: null, destinationType: 'mobile_topup', customerInstructions: 'Phone and operator', fields: mobileFields },
        ],
      },
    })
    expect(html).toContain(`lang="${locale}" dir="${direction}"`)
    expect(html.match(/customer-flexy-rate-notice/g)).toHaveLength(1)
    expect(html).toContain(title)
    expect(html).toContain(rateTerm)
    expect(html.indexOf('customer-flexy-rate-notice')).toBeGreaterThan(html.indexOf('FLEXY'))
    expect(html).toContain('data-expected="9007199254740993.01"')
    expect(html).not.toMatch(/parseFloat|Number\(.*amount|exchangeRate/)
  })

  it('ships visually distinct informational treatments for eligibility and Flexy rates', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('.customer-eligibility-notice {')
    expect(css).toContain('border: 1px solid rgba(77,231,255,.46)')
    expect(css).toContain('.customer-flexy-rate-notice { grid-column: 1 / -1;')
    expect(css).toContain('border: 1px solid rgba(51,245,178,.42)')
    expect(css).toContain('.customer-shop-dialog-backdrop { position: fixed;')
  })

  it('renders an owner-safe localized allocation replacement action without amount or internal IDs', () => {
    const html = renderCustomerAppPage('/app/withdrawals', 'en', {
      locale: 'en', items: [],
      replacements: {
        requests: [{ reference: '123e4567-e89b-42d3-a456-426614174000', amountUsd: '2.27', status: 'pending_customer', expiresAt: '2026-10-05T12:00:00Z' }],
        methods: [{ id: 2, code: 'usdt', displayName: 'USDT', customerInstructions: 'Network and wallet', payoutCurrency: 'USDT', destinationType: 'usdt_wallet', fields: usdtFields }],
      },
    })
    expect(html).toContain('Update a failed payout destination')
    expect(html).toContain('data-replacement-form')
    expect(html).toContain('$2.27')
    expect(html).not.toContain('allocationId')
    expect(html).not.toContain('withdrawalId')
    expect(html).not.toContain('name="amount"')
    expect(customerAppTranslationsComplete()).toBe(true)
  })

  it('ships accessible responsive portal styles and noindexes app route shells', () => {
    const css = readFileSync('site/src/styles.css', 'utf8')
    const vite = readFileSync('site/vite.config.mts', 'utf8')
    expect(css).toContain('.customer-mobile-nav')
    expect(css).toContain('@media (max-width: 520px)')
    expect(css).toContain('.customer-orders-header { display: none; }')
    expect(css).toContain('.customer-order-row { grid-template-columns: 1fr; }')
    expect(css).toContain('.customer-order-cell::before { content: attr(data-label);')
    expect(css).toContain('@media(max-width:600px){.promo-carousel{grid-auto-columns:88%}}')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(vite).toContain('noindex,nofollow')
    for (const route of customerAppRoutes) expect(vite).toContain(`'${route}'`)
  })
})
