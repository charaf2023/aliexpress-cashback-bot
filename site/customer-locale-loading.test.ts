import { afterEach, describe, expect, it, vi } from 'vitest'

type Locale = 'ar' | 'en' | 'fr'

function browser(initialLocale: Locale | null = null) {
  const storage = new Map<string, string>()
  if (initialLocale) storage.set('cashly_public_locale', initialLocale)
  const frames: string[] = []
  let html = ''
  const root = {
    get innerHTML() { return html },
    set innerHTML(value: string) { html = value; frames.push(value) },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: vi.fn(),
  } as unknown as HTMLElement
  const documentElement = { lang: 'ar', dir: 'rtl' }
  vi.stubGlobal('location', new URL('https://cash-ly.com/app/orders'))
  vi.stubGlobal('document', { documentElement, querySelector: () => null, addEventListener: vi.fn(), referrer: '' })
  vi.stubGlobal('window', {
    addEventListener: vi.fn(), scrollTo: vi.fn(),
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  })
  let serverLocale: Locale = initialLocale ?? 'ar'
  let releaseMe: (() => void) | null = null
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/me') {
      await new Promise<void>(resolve => { releaseMe = resolve })
      return Response.json({ authenticated: true, locale: serverLocale, cacheScope: 'verified-session',
        destinationCountryCode: 'DZ', destinationCountryConfirmed: true, unreadNotificationCount: 0 })
    }
    if (path.startsWith('/api/customer/orders')) return Response.json({ items: [], page: 1, totalPages: 1, total: 0 })
    throw new Error(`Unexpected request: ${path}`)
  })
  vi.stubGlobal('fetch', fetcher)
  return {
    root, frames, storage, documentElement, fetcher,
    setServerLocale: (value: Locale) => { serverLocale = value },
    release: async () => { await vi.waitFor(() => expect(releaseMe).not.toBeNull()); releaseMe!(); releaseMe = null },
  }
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

describe('customer locale during bootstrap and navigation', () => {
  it.each([
    ['en', 'Loading your account', 'ltr'],
    ['fr', 'Chargement de votre compte', 'ltr'],
    ['ar', 'جارٍ تحميل حسابك', 'rtl'],
  ] as const)('%s stays localized during internal navigation after session verification', async (locale, loading, direction) => {
    const env = browser(locale)
    const { initializeCustomerApp } = await import('./src/customer-app')
    const first = initializeCustomerApp(env.root, '/app/orders')
    expect(env.root.innerHTML).not.toMatch(/جارٍ تحميل حسابك|Loading your account|Chargement de votre compte/)
    await env.release(); await first

    // The verified locale survives route remounts even if storage is unavailable.
    env.storage.clear()
    const second = initializeCustomerApp(env.root, '/app/orders/add')
    expect(env.root.innerHTML).toContain(loading)
    expect(env.documentElement).toMatchObject({ lang: locale, dir: direction })
    if (locale !== 'ar') expect(env.root.innerHTML).not.toContain('جارٍ تحميل حسابك')
    await env.release(); await second
    expect(env.frames.filter(frame => frame.includes('customer-loading'))).toHaveLength(3)
  })

  it('keeps hard-reload loading neutral until the server confirms the account locale', async () => {
    const env = browser('fr')
    const { initializeCustomerApp } = await import('./src/customer-app')
    const first = initializeCustomerApp(env.root, '/app/orders')
    await env.release(); await first
    vi.resetModules() // Simulate a new document, retaining only the existing browser preference.
    const { initializeCustomerApp: reloadedApp } = await import('./src/customer-app')
    const reloaded = reloadedApp(env.root, '/app/orders/add')
    expect(env.root.innerHTML).not.toMatch(/جارٍ تحميل حسابك|Loading your account|Chargement de votre compte/)
    expect(env.documentElement).toMatchObject({ lang: 'und', dir: 'auto' })
    await env.release(); await reloaded
    expect(env.root.innerHTML).toContain('lang="fr" dir="ltr"')
    expect(env.fetcher.mock.calls.filter(([path]) => path === '/api/me')).toHaveLength(2)
  })

  it('ignores an outdated public preference during account bootstrap', async () => {
    const env = browser('ar')
    env.setServerLocale('fr')
    const { initializeCustomerApp } = await import('./src/customer-app')
    const loading = initializeCustomerApp(env.root, '/app/orders/add')
    expect(env.root.innerHTML).not.toContain('جارٍ تحميل حسابك')
    await env.release(); await loading
    expect(env.root.innerHTML).toContain('lang="fr" dir="ltr"')
    expect(env.storage.get('cashly_public_locale')).toBe('fr')
    expect(env.documentElement).toMatchObject({ lang: 'fr', dir: 'ltr' })
  })

  it('renders a text-free loader when no locale is known, then uses the verified account locale', async () => {
    const env = browser()
    env.setServerLocale('en')
    const { initializeCustomerApp } = await import('./src/customer-app')
    const loading = initializeCustomerApp(env.root, '/app/orders/add')
    expect(env.root.innerHTML).toContain('customer-loader')
    expect(env.root.innerHTML).not.toMatch(/جارٍ تحميل حسابك|Loading your account|Chargement de votre compte/)
    expect(env.documentElement).toMatchObject({ lang: 'und', dir: 'auto' })
    await env.release(); await loading
    expect(env.root.innerHTML).toContain('lang="en" dir="ltr"')
    expect(env.storage.get('cashly_public_locale')).toBe('en')
  })

  it.each([
    ['en', 'Loading your account', 'ltr'],
    ['fr', 'Chargement de votre compte', 'ltr'],
    ['ar', 'جارٍ تحميل حسابك', 'rtl'],
  ] as const)('%s account onboarding without a route locale stays neutral until verification', async (locale, _loading, _direction) => {
    const env = browser(locale)
    vi.stubGlobal('location', new URL('https://cash-ly.com/auth/onboarding/country'))
    const { initializeCountryOnboarding } = await import('./src/customer-app')
    const pending = initializeCountryOnboarding(env.root)
    expect(env.root.innerHTML).not.toMatch(/جارٍ تحميل حسابك|Loading your account|Chargement de votre compte/)
    expect(env.documentElement).toMatchObject({ lang: 'und', dir: 'auto' })
    // The mocked account is confirmed, so onboarding returns to the app.
    vi.stubGlobal('location', { ...location, pathname: '/auth/onboarding/country', search: '', replace: vi.fn() })
    await env.release(); await pending
  })
})
