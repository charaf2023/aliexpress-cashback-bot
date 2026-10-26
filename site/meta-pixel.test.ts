import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createMetaCashlyFunnelTracker, createMetaPageViewTracker, createMetaRegistrationTracker, META_PIXEL_ID } from './src/meta-pixel'
import { navigateAfterIdentityDecision } from './src/customer-app'

function harness(initialUrl = 'https://cash-ly.com/', enabled = true) {
  const appended: HTMLScriptElement[] = []
  const scriptListeners = new Map<string, () => void>()
  const pixelWindow = { location: new URL(initialUrl) } as unknown as Window
  const pixelDocument = {
    referrer: '',
    createElement: () => ({ async: false, src: '', addEventListener: (name: string, callback: () => void) => { scriptListeners.set(name, callback) } }),
    head: { appendChild: (script: HTMLScriptElement) => { appended.push(script); queueMicrotask(() => scriptListeners.get('load')?.()) } },
  } as unknown as Document
  const track = createMetaPageViewTracker(pixelWindow, pixelDocument, enabled)
  const calls = () => (pixelWindow as Window & { fbq?: { queue?: unknown[][] } }).fbq?.queue ?? []
  const navigate = (url: string) => { (pixelWindow as unknown as { location: URL }).location = new URL(url) }
  return { track, calls, navigate, appended, pixelWindow, pixelDocument }
}

describe('Meta Pixel PageView and registration', () => {
  it('initializes the configured Pixel once and emits one initial PageView without a real request', () => {
    const page = harness()
    page.track()
    page.track()
    expect(META_PIXEL_ID).toBe('1802060247620880')
    expect(page.appended).toHaveLength(1)
    expect(page.appended[0]?.src).toBe('https://connect.facebook.net/en_US/fbevents.js')
    expect(page.calls()).toEqual([
      ['set', 'autoConfig', false, META_PIXEL_ID],
      ['init', META_PIXEL_ID],
      ['track', 'PageView'],
    ])
  })

  it('tracks genuine same-document customer route changes, not duplicate renders', () => {
    const page = harness('https://cash-ly.com/app/')
    page.track()
    page.navigate('https://cash-ly.com/app/orders/')
    page.track()
    page.track()
    page.navigate('https://cash-ly.com/app/deals/')
    page.track()
    expect(page.calls().filter((call) => call[0] === 'track')).toHaveLength(3)
    expect(page.calls().filter((call) => call[0] === 'init')).toHaveLength(1)
  })

  it('delivers later PageViews after the external Pixel script activates its dispatcher', () => {
    const page = harness()
    page.track()
    const dispatched: unknown[][] = []
    ;(page.pixelWindow as Window & { fbq: { callMethod?: (...args: unknown[]) => void } }).fbq.callMethod = (...args) => { dispatched.push(args) }
    page.navigate('https://cash-ly.com/faq/')
    page.track()
    expect(dispatched).toEqual([['track', 'PageView']])
    expect(page.calls().filter((call) => call[0] === 'track')).toHaveLength(1)
  })

  it('does not initialize on auth callbacks, private detail URLs, or arbitrary query data', () => {
    for (const url of [
      'https://cash-ly.com/auth/identity/callback?token=private',
      'https://cash-ly.com/app/orders/123e4567-e89b-12d3-a456-426614174000',
      'https://cash-ly.com/app/orders/?reference=private',
      'https://cash-ly.com/app/?email=private@example.com',
    ]) {
      const page = harness(url)
      page.track()
      expect(page.calls()).toEqual([])
      expect(page.appended).toHaveLength(0)
    }
  })

  it('accepts only the bounded ad click ID query and remains disabled in development', () => {
    const page = harness('https://cash-ly.com/?fbclid=abc_123')
    page.track()
    expect(page.calls().filter((call) => call[0] === 'track')).toHaveLength(1)
    const disabled = harness('https://cash-ly.com/', false)
    disabled.track()
    expect(disabled.calls()).toEqual([])
    expect(disabled.appended).toHaveLength(0)
  })

  it('emits CompleteRegistration once only after the successful new-account response', async () => {
    const page = harness('https://cash-ly.com/auth/identity/decision')
    const registration = createMetaRegistrationTracker(page.pixelWindow, page.pixelDocument, true)
    const navigate = vi.fn()
    const onNewAccount = vi.fn(registration)
    const origin = 'https://cash-ly.com'
    expect(await navigateAfterIdentityDecision({ ok: true },
      { location: `${origin}/auth/onboarding/country`, accountCreated: true }, origin, navigate, onNewAccount)).toBe(true)
    expect(onNewAccount).toHaveBeenCalledOnce()
    expect(navigate).toHaveBeenCalledWith(`${origin}/auth/onboarding/country`)
    await registration() // duplicate render/callback in the same document
    expect(page.calls()).toEqual([
      ['set', 'autoConfig', false, META_PIXEL_ID],
      ['init', META_PIXEL_ID],
      ['track', 'CompleteRegistration'],
    ])
    expect(page.appended).toHaveLength(1)
    // A refreshed document has no successful create_new response to consume.
    const refresh = harness('https://cash-ly.com/auth/onboarding/country')
    refresh.track()
    expect(refresh.calls()).toEqual([])
  })

  it('does not register on login, linking, failed creation, or untrusted navigation', async () => {
    const page = harness('https://cash-ly.com/auth/identity/telegram-decision')
    const registration = createMetaRegistrationTracker(page.pixelWindow, page.pixelDocument, true)
    const navigate = vi.fn()
    const origin = 'https://cash-ly.com'
    for (const [ok, data] of [
      [true, { location: '/app/' }], // existing identity login/link
      [false, { location: '/app/', accountCreated: true }], // failed server response
      [true, null], // abandoned or failed request
      [true, { location: 'https://attacker.invalid/', accountCreated: true }],
    ] as const) await navigateAfterIdentityDecision({ ok }, data, origin, navigate, registration)
    expect(page.calls()).toEqual([])
    expect(page.appended).toHaveLength(0)
    page.navigate('https://cash-ly.com/app/')
    await registration() // returning signed-in user cannot trigger registration
    expect(page.calls()).toEqual([])
  })

  it('does not send an OAuth callback referrer or URL parameters to Meta', async () => {
    const unsafe = harness('https://cash-ly.com/auth/identity/decision')
    ;(unsafe.pixelDocument as unknown as { referrer: string }).referrer = 'https://cash-ly.com/auth/google/callback?code=private'
    await createMetaRegistrationTracker(unsafe.pixelWindow, unsafe.pixelDocument, true)()
    expect(unsafe.calls()).toEqual([])
    const query = harness('https://cash-ly.com/auth/identity/decision?email=private@example.com')
    await createMetaRegistrationTracker(query.pixelWindow, query.pixelDocument, true)()
    expect(query.calls()).toEqual([])
    const refreshedDecision = harness('https://cash-ly.com/auth/identity/decision')
    ;(refreshedDecision.pixelDocument as unknown as { referrer: string }).referrer = 'https://cash-ly.com/auth/identity/decision'
    await createMetaRegistrationTracker(refreshedDecision.pixelWindow, refreshedDecision.pixelDocument, true)()
    expect(refreshedDecision.calls().filter((call) => call[0] === 'track')).toEqual([['track', 'CompleteRegistration']])
  })

  it('suppresses simultaneous duplicate registration tracking attempts', async () => {
    const page = harness('https://cash-ly.com/auth/identity/decision')
    const registration = createMetaRegistrationTracker(page.pixelWindow, page.pixelDocument, true)
    const first = registration()
    const duplicate = registration()
    expect(duplicate).toBe(first)
    await Promise.all([first, duplicate])
    expect(page.calls().filter((call) => call[0] === 'track')).toEqual([['track', 'CompleteRegistration']])
    expect(page.calls().filter((call) => call[0] === 'init')).toHaveLength(1)
  })

  it('never blocks a completed registration when Meta is unavailable', async () => {
    const navigate = vi.fn()
    expect(await navigateAfterIdentityDecision({ ok: true },
      { location: '/auth/onboarding/country', accountCreated: true }, 'https://cash-ly.com',
      navigate, async () => { throw new Error('Pixel unavailable') })).toBe(true)
    expect(navigate).toHaveBeenCalledWith('https://cash-ly.com/auth/onboarding/country')
  })

  it('preserves PageView behavior and does not load a registration Pixel in development', async () => {
    const page = harness('https://cash-ly.com/')
    page.track()
    page.navigate('https://cash-ly.com/app/')
    page.track()
    expect(page.calls().filter((call) => call[0] === 'track')).toEqual([
      ['track', 'PageView'], ['track', 'PageView'],
    ])
    const dev = harness('https://cash-ly.com/auth/identity/decision', false)
    await createMetaRegistrationTracker(dev.pixelWindow, dev.pixelDocument, false)()
    expect(dev.appended).toHaveLength(0)
  })

  it('emits only parameter-free funnel events on their safe customer routes, without a second Pixel', () => {
    const page = harness('https://cash-ly.com/app/shop/')
    page.track()
    const funnel = createMetaCashlyFunnelTracker(page.pixelWindow, page.pixelDocument, true)
    funnel('CashbackLinkGenerated')
    funnel('CashbackLinkGenerated') // two distinct successful generations may each fire
    funnel('CashbackRefAdded') // wrong route
    page.navigate('https://cash-ly.com/app/orders/add/')
    page.track()
    funnel('CashbackRefAdded')
    expect(page.calls()).toEqual([
      ['set', 'autoConfig', false, META_PIXEL_ID], ['init', META_PIXEL_ID],
      ['track', 'PageView'],
      ['trackCustom', 'CashbackLinkGenerated'], ['trackCustom', 'CashbackLinkGenerated'],
      ['track', 'PageView'], ['trackCustom', 'CashbackRefAdded'],
    ])
    expect(page.appended).toHaveLength(1)
  })

  it('tracks successful anonymous link generation on the homepage but not a failed generation', () => {
    const page = harness('https://cash-ly.com/')
    page.track()
    const funnel = createMetaCashlyFunnelTracker(page.pixelWindow, page.pixelDocument, true)
    // The public submit handler invokes this callback only after a usable 200 response.
    expect(page.calls().filter(call => call[0] === 'trackCustom')).toEqual([])
    funnel('CashbackLinkGenerated')
    expect(page.calls().filter(call => call[0] === 'trackCustom')).toEqual([['trackCustom', 'CashbackLinkGenerated']])
    expect(page.appended).toHaveLength(1)
  })

  it('tracks a new pending-order signup once and the resumed claim only after creation', async () => {
    const origin = 'https://cash-ly.com'
    const decision = harness(`${origin}/auth/identity/decision`)
    const registration = createMetaRegistrationTracker(decision.pixelWindow, decision.pixelDocument, true)
    const navigate = vi.fn()
    expect(await navigateAfterIdentityDecision({ ok: true },
      { location: '/auth/onboarding/country', accountCreated: true }, origin, navigate, registration)).toBe(true)
    expect(decision.calls().filter(call => call[0] === 'track')).toEqual([['track', 'CompleteRegistration']])
    await registration()
    expect(decision.calls().filter(call => call[0] === 'track')).toHaveLength(1)

    const resumed = harness(`${origin}/app/`)
    ;(resumed.pixelDocument as unknown as { referrer: string }).referrer = `${origin}/auth/onboarding/country`
    const funnel = createMetaCashlyFunnelTracker(resumed.pixelWindow, resumed.pixelDocument, true)
    // An anonymous submission or an existing/failed claim never invokes the success callback.
    expect(resumed.calls()).toEqual([])
    funnel('CashbackRefAdded')
    expect(resumed.calls().filter(call => call[0] === 'trackCustom')).toEqual([['trackCustom', 'CashbackRefAdded']])

    const existing = harness(`${origin}/auth/identity/telegram-decision`)
    const existingRegistration = createMetaRegistrationTracker(existing.pixelWindow, existing.pixelDocument, true)
    expect(await navigateAfterIdentityDecision({ ok: true }, { location: '/app/' }, origin, vi.fn(), existingRegistration)).toBe(true)
    expect(existing.calls()).toEqual([])
    const returning = harness(`${origin}/app/`)
    ;(returning.pixelDocument as unknown as { referrer: string }).referrer = `${origin}/auth/identity/telegram-decision`
    createMetaCashlyFunnelTracker(returning.pixelWindow, returning.pixelDocument, true)('CashbackRefAdded')
    expect(returning.calls().filter(call => call[0] === 'trackCustom')).toEqual([['trackCustom', 'CashbackRefAdded']])
  })

  it('does not emit funnel events from unsafe URLs, private referrers, or development', () => {
    for (const url of [
      'https://cash-ly.com/app/shop/?productUrl=private',
      'https://cash-ly.com/app/orders/add/?orderId=private',
      'https://cash-ly.com/app/orders/private',
    ]) {
      const page = harness(url)
      const funnel = createMetaCashlyFunnelTracker(page.pixelWindow, page.pixelDocument, true)
      funnel('CashbackLinkGenerated'); funnel('CashbackRefAdded')
      expect(page.calls()).toEqual([])
    }
    const privateReferrer = harness('https://cash-ly.com/app/orders/add/')
    ;(privateReferrer.pixelDocument as unknown as { referrer: string }).referrer = 'https://cash-ly.com/app/orders/private'
    createMetaCashlyFunnelTracker(privateReferrer.pixelWindow, privateReferrer.pixelDocument, true)('CashbackRefAdded')
    expect(privateReferrer.calls()).toEqual([])
    const dev = harness('https://cash-ly.com/app/shop/', false)
    createMetaCashlyFunnelTracker(dev.pixelWindow, dev.pixelDocument, false)('CashbackLinkGenerated')
    expect(dev.appended).toHaveLength(0)
  })

  it('is present only in Website, with no Admin bundle entry or misleading conversion events', () => {
    const main = readFileSync('site/src/main.ts', 'utf8')
    const customer = readFileSync('site/src/customer-app.ts', 'utf8')
    const pixel = readFileSync('site/src/meta-pixel.ts', 'utf8')
    const headers = readFileSync('site/public/_headers', 'utf8')
    const adminEntry = readFileSync('admin/app/main.tsx', 'utf8')
    const adminHtml = readFileSync('admin/index.html', 'utf8')
    expect(main).toContain('trackMetaPageView()')
    expect(customer).toContain('trackMetaPageView()')
    expect(adminEntry).not.toMatch(/meta-pixel|facebook|fbq/)
    expect(adminHtml).not.toMatch(/meta-pixel|facebook|fbq/)
    expect(headers).toMatch(/script-src 'self' https:\/\/connect\.facebook\.net https:\/\/challenges\.cloudflare\.com;/)
    expect(headers).toMatch(/connect-src 'self' https:\/\/www\.facebook\.com https:\/\/challenges\.cloudflare\.com;/)
    expect(headers).toContain('frame-src https://challenges.cloudflare.com;')
    expect(pixel).toContain("('track', 'CompleteRegistration')")
    expect(pixel).toContain("'trackCustom', event")
    expect(pixel).not.toMatch(/Purchase|Lead|CashbackFirstTrackedOrder|InitiateCheckout|AddPaymentInfo|AddToCart/)
  })
})
