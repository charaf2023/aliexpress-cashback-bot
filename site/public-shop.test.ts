import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderPublicShop, renderPublicShopResult, renderShopEstimate, scrollToPublicOrderCard, submitPublicOrder, submitPublicShop } from './src/public-shop'
import { renderHomepage } from './src/homepage'

vi.mock('./src/turnstile', () => ({ challengeAnonymousAction: vi.fn(async () => ({ token: 'fresh-test-token', finish: vi.fn() })) }))

afterEach(() => vi.unstubAllGlobals())

describe('public homepage shopping card', () => {
  it('keeps account access in the header, sends Start Now to the generator, and hides the robot on phones', () => {
    const ar = renderHomepage('ar')
    const en = renderHomepage('en')
    const fr = renderHomepage('fr')
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(ar).toContain('تسجيل الدخول / إنشاء حساب')
    expect(en).toContain('Sign in / Create account')
    expect(fr).toContain('Connexion / Créer un compte')
    expect(ar).toContain('href="#generate-link" data-hero-start')
    expect(ar).toContain('ابدأ الآن')
    expect(css).toContain('@media (max-width: 600px)')
    expect(css).toContain('.hero-visual { display: none; }')
    expect(css).toContain('.nav .button-auth { display: inline-flex;')
  })
  it.each(['ar', 'en', 'fr'] as const)('renders the %s localized inline generator before the seven steps', (locale) => {
    const html = renderHomepage(locale)
    expect(html).toContain('data-public-shop-form')
    expect(html.indexOf('data-public-shop-form')).toBeLessThan(html.indexOf('class="cashly-flow"'))
    expect(html).toContain('name="countryCode"')
    expect(html).toContain('data-public-shop-result')
    expect(html).not.toContain('customer share')
    expect(renderPublicShop(locale)).not.toContain('70%')
  })

  it('shows only validated provider price, an honest cashback fallback, safe links, and sign-in after success', () => {
    const html = renderPublicShopResult('en', { offers: [{ url: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: '12.50' })
    expect(html).toContain('$12.50')
    expect(html).toContain('Estimated cashback')
    expect(html).toContain('Available after your order is confirmed')
    expect(html).toContain('href="#public-order-card" data-public-order-scroll')
    expect(html).toContain('data-public-copy-url')
    expect(renderPublicShopResult('en', { offers: [{ url: 'https://evil.example/' }], indicativePriceUsd: '12.50' })).toBe('')
    expect(renderPublicShopResult('en', { offers: [{ url: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: '<script>' })).not.toContain('<script>')
  })

  it('centers the orange Order ID card from the generated-link shortcut, not the How-To section', () => {
    const page = renderPublicShop('en')
    const result = renderPublicShopResult('en', { offers: [{ url: 'https://s.click.aliexpress.com/e/_safe' }] })
    expect(page).toContain('class="public-order-card" id="public-order-card"')
    expect(result).toContain('href="#public-order-card" data-public-order-scroll')
    expect(result).not.toContain('href="#how"')
    const entrypoint = readFileSync('site/src/main.ts', 'utf8')
    expect(entrypoint).toContain("closest<HTMLAnchorElement>('[data-public-order-scroll]')")
    expect(entrypoint).toContain('scrollToPublicOrderCard(root,')
    const card = { scrollIntoView: vi.fn() } as unknown as HTMLElement
    const root = { querySelector: vi.fn((selector: string) => selector === '#public-order-card' ? card : null) } as unknown as ParentNode
    expect(scrollToPublicOrderCard(root, false)).toBe(true)
    expect(card.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    expect(scrollToPublicOrderCard(root, true)).toBe(true)
    expect(card.scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'auto', block: 'center' })
    expect(root.querySelector).toHaveBeenCalledWith('#public-order-card')
  })

  it.each(['ar', 'en', 'fr'] as const)('renders a derived amount but no internal percentages in %s', (locale) => {
    const html = renderShopEstimate(locale, { indicativePriceUsd: '20.00', estimatedCashbackUsd: '1.40' })
    expect(html).toContain('$20.00')
    expect(html).toContain('~$1.40')
    expect(html).not.toMatch(/10%|70%|commission_rate|customer_share/i)
  })

  it('emits one existing funnel event only for a usable successful response, never on failure', async () => {
    vi.stubGlobal('FormData', class { get(name: string) { return name === 'countryCode' ? 'DZ' : 'https://www.aliexpress.com/item/1.html' } })
    const button = { disabled: false, textContent: '' } as HTMLButtonElement
    const form = { dataset: {}, setAttribute: vi.fn(), querySelector: () => button } as unknown as HTMLFormElement
    const result = { hidden: true, innerHTML: '' } as HTMLElement
    const feedback = { textContent: '' } as HTMLElement
    const onGenerated = vi.fn()
    const input = { form, result, feedback, locale: 'en' as const, onGenerated }
    await submitPublicShop({ ...input, request: async () => Response.json({ error: 'invalid_link' }, { status: 422 }) })
    expect(onGenerated).not.toHaveBeenCalled()
    await submitPublicShop({ ...input, request: async () => Response.json({ offers: [{ url: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: null }) })
    expect(onGenerated).toHaveBeenCalledOnce()
    expect(result.hidden).toBe(false)
    expect(result.innerHTML).toContain('href="#public-order-card" data-public-order-scroll')
  })

  it('does not request a provider link or emit Meta when the challenge fails', async () => {
    vi.stubGlobal('FormData', class { get(name: string) { return name === 'countryCode' ? 'DZ' : 'https://www.aliexpress.com/item/1.html' } })
    const form = { dataset: {}, setAttribute: vi.fn(), querySelector: () => ({ disabled: false, innerHTML: '' }) } as unknown as HTMLFormElement
    const request = vi.fn()
    const onGenerated = vi.fn()
    await submitPublicShop({ form, result: { hidden: true } as HTMLElement, feedback: { textContent: '' } as HTMLElement,
      locale: 'en', request, onGenerated, challenge: async () => { throw new Error('challenge_failed') } })
    expect(request).not.toHaveBeenCalled()
    expect(onGenerated).not.toHaveBeenCalled()
  })

  it('keeps the public Generate button in its own grid slot through Turnstile and loading', async () => {
    const html = renderPublicShop('ar')
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(html.indexOf('data-public-shop-submit')).toBeLessThan(html.indexOf('data-public-turnstile'))
    expect(css).toContain('.public-shop-card form .public-turnstile { grid-column: 1 / -1; }')
    expect(css).toContain('minmax(220px, .7fr)')
    expect(css).toContain('.public-shop-generate.is-loading::before')
    vi.stubGlobal('FormData', class { get(name: string) { return name === 'countryCode' ? 'DZ' : 'https://www.aliexpress.com/item/1.html' } })
    const label = { textContent: 'إنشاء رابط الكاش باك' } as HTMLElement
    const button = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() }, querySelector: () => label } as unknown as HTMLButtonElement
    const form = { dataset: {}, setAttribute: vi.fn(), querySelector: (selector: string) => selector === '[data-public-shop-submit]' ? button : {} } as unknown as HTMLFormElement
    let finishChallenge!: (value: { token: string; finish: () => void }) => void
    const challenge = vi.fn(() => new Promise<{ token: string; finish: () => void }>(resolve => { finishChallenge = resolve }))
    const request = vi.fn(async () => Response.json({ error: 'invalid_link' }, { status: 422 }))
    const input = { form, result: { hidden: true } as HTMLElement, feedback: { textContent: '' } as HTMLElement, locale: 'ar' as const, challenge, request }
    const pending = submitPublicShop(input)
    expect(button.disabled).toBe(true)
    expect(label.textContent).toBe('جارٍ إنشاء الرابط…')
    expect(button.classList.add).toHaveBeenCalledWith('is-loading')
    expect(await submitPublicShop(input)).toBe(false)
    expect(request).not.toHaveBeenCalled()
    finishChallenge({ token: 'fresh-token', finish: vi.fn() })
    await pending
    expect(request).toHaveBeenCalledOnce()
    expect(button.disabled).toBe(false)
    expect(label.textContent).toBe('إنشاء رابط الكاش باك')
    expect(button.classList.remove).toHaveBeenCalledWith('is-loading')
  })

  it('keeps the token live until the protected request completes, then resets it', async () => {
    vi.stubGlobal('FormData', class { get(name: string) { return name === 'countryCode' ? 'DZ' : 'https://www.aliexpress.com/item/1.html' } })
    const finish = vi.fn()
    const form = { dataset: {}, setAttribute: vi.fn(), querySelector: () => ({ disabled: false, innerHTML: '' }) } as unknown as HTMLFormElement
    await submitPublicShop({ form, result: { hidden: true } as HTMLElement, feedback: { textContent: '' } as HTMLElement,
      locale: 'en', challenge: async () => ({ token: 'fresh-token', finish }), request: async (_url, init) => {
        expect(finish).not.toHaveBeenCalled()
        expect(JSON.parse(String(init.body)).turnstileToken).toBe('fresh-token')
        return Response.json({ error: 'verification_required' }, { status: 403 })
      } })
    expect(finish).toHaveBeenCalledOnce()
  })

  it.each(['ar', 'en', 'fr'] as const)('shows a clearly illustrative demo and the after-purchase Order ID journey in %s', locale => {
    const html = renderPublicShop(locale)
    expect(html).toContain('data-public-shop-demo')
    expect(html).toContain('$249.00')
    expect(html).toContain('~$12.45')
    expect(html).toContain('<span class="public-after-purchase-line"')
    expect(html).not.toContain('C70 65')
    expect(html).toContain('public-after-purchase')
    expect(html).toContain('data-public-order-form')
    expect(html).toContain('data-public-order-dialog')
    expect(html.indexOf('public-after-purchase')).toBeGreaterThan(html.indexOf('data-public-shop-result'))
    expect(html.indexOf('data-public-order-form')).toBeGreaterThan(html.indexOf('public-after-purchase'))
    expect(html).not.toMatch(/customer_share_bps|commission_rate|70%/)
  })

  it('renders one primary link while extra options are in a native closed disclosure', () => {
    const offers = [1, 2, 3].map(n => ({ url: `https://s.click.aliexpress.com/e/_safe${n}` }))
    const html = renderPublicShopResult('en', { offers, indicativePriceUsd: '20.00', estimatedCashbackUsd: '1.40' })
    expect(html).toContain('~$1.40')
    expect(html).toContain('public-shop-offer--primary')
    expect(html).toContain('<details class="public-shop-more"><summary>Show other shopping options (2)</summary>')
    expect(html).not.toContain('<details class="public-shop-more" open')
    expect(html.indexOf('_safe1')).toBeLessThan(html.indexOf('<details'))
    expect(html.indexOf('_safe2')).toBeGreaterThan(html.indexOf('<details'))
    expect(html.indexOf('_safe3')).toBeGreaterThan(html.indexOf('_safe2'))
  })

  it('replaces the demo only after a genuine generated result, without a provider call on render', async () => {
    const html = renderPublicShop('en')
    expect(html).toContain('data-public-shop-demo')
    vi.stubGlobal('FormData', class { get(name: string) { return name === 'countryCode' ? 'DZ' : 'https://www.aliexpress.com/item/1.html' } })
    const demo = { hidden: false } as HTMLElement
    const form = { dataset: {}, setAttribute: vi.fn(), querySelector: () => ({ disabled: false, innerHTML: '' }) } as unknown as HTMLFormElement
    const result = { hidden: true, innerHTML: '' } as HTMLElement
    await submitPublicShop({ form, result, feedback: { textContent: '' } as HTMLElement, demo, locale: 'en',
      request: async () => Response.json({ offers: [{ url: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: '20.00', estimatedCashbackUsd: '1.40' }), onGenerated: vi.fn() })
    expect(demo.hidden).toBe(true)
    expect(result.innerHTML).toContain('~$1.40')
  })

  it('validates an anonymous Order ID, then opens auth only after the server accepts the handoff', async () => {
    vi.stubGlobal('FormData', class { get() { return '90071992547409931234' } })
    const button = { disabled: false } as HTMLButtonElement
    const form = { dataset: {}, querySelector: () => button } as unknown as HTMLFormElement
    const feedback = { textContent: '' } as HTMLElement
    const dialog = { showModal: vi.fn(), querySelector: () => ({ focus: vi.fn() }) } as unknown as HTMLDialogElement
    const calls: string[] = []
    await submitPublicOrder({ form, feedback, dialog, locale: 'en', request: async url => {
      calls.push(url)
      return url === '/api/me' ? Response.json({ error: 'unauthenticated' }, { status: 401 })
        : Response.json({ pending: true }, { status: 202 })
    } })
    expect(calls).toEqual(['/api/me', '/api/public/order-handoff'])
    expect(dialog.showModal).toHaveBeenCalledOnce()
    expect(calls).not.toContain('/api/customer/orders')
    dialog.showModal = vi.fn()
    await submitPublicOrder({ form, feedback, dialog, locale: 'en', request: async url => url === '/api/me'
      ? Response.json({ error: 'unauthenticated' }, { status: 401 }) : Response.json({ error: 'unavailable' }, { status: 503 }) })
    expect(dialog.showModal).not.toHaveBeenCalled()
  })

  it('shows immediate loading, blocks a second submit, and restores the stable button after an error', async () => {
    vi.stubGlobal('FormData', class { get() { return '90071992547409931234' } })
    const label = { textContent: 'Submit Order ID' } as HTMLElement
    const button = { disabled: false, classList: { add: vi.fn(), remove: vi.fn() }, querySelector: () => label } as unknown as HTMLButtonElement
    const form = { dataset: {}, setAttribute: vi.fn(), querySelector: () => button } as unknown as HTMLFormElement
    const feedback = { textContent: '' } as HTMLElement
    const dialog = { showModal: vi.fn() } as unknown as HTMLDialogElement
    let resolveRequest!: (response: Response) => void
    const request = vi.fn((url: string) => url === '/api/me'
      ? new Promise<Response>(resolve => { resolveRequest = resolve })
      : Promise.resolve(Response.json({ error: 'unavailable' }, { status: 503 })))
    const pending = submitPublicOrder({ form, feedback, dialog, locale: 'en', request })
    expect(button.disabled).toBe(true)
    expect(label.textContent).toBe('Continuing...')
    expect(form.setAttribute).toHaveBeenCalledWith('aria-busy', 'true')
    expect(await submitPublicOrder({ form, feedback, dialog, locale: 'en', request })).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    resolveRequest(Response.json({ error: 'unavailable' }, { status: 503 }))
    await pending
    expect(button.disabled).toBe(false)
    expect(label.textContent).toBe('Submit Order ID')
    expect(feedback.textContent).toContain('Please try again')
    expect(dialog.showModal).not.toHaveBeenCalled()
    const css = readFileSync('site/src/styles.css', 'utf8')
    expect(css).toContain('.public-order-card form .public-turnstile { grid-column: 1 / -1; grid-row: 2; }')
    expect(css).toContain('.public-order-card .button.is-loading::before')
  })

  it('rejects a malformed anonymous Order ID before auth or server requests', async () => {
    vi.stubGlobal('FormData', class { get() { return 'bad' } })
    const dialog = { showModal: vi.fn() } as unknown as HTMLDialogElement
    const request = vi.fn()
    const feedback = { textContent: '' } as HTMLElement
    await submitPublicOrder({ form: { dataset: {}, querySelector: () => null } as unknown as HTMLFormElement,
      feedback, dialog, locale: 'en', request })
    expect(request).not.toHaveBeenCalled()
    expect(dialog.showModal).not.toHaveBeenCalled()
    expect(feedback.textContent).toContain('10 to 30')
  })

  it('uses the authoritative claim directly for an already authenticated visitor without an auth prompt', async () => {
    vi.stubGlobal('FormData', class { get() { return '90071992547409931234' } })
    vi.stubGlobal('document', { cookie: `__Host-cashly_csrf=${'a'.repeat(43)}` })
    const form = { dataset: {}, hidden: false, querySelector: () => ({ disabled: false }) } as unknown as HTMLFormElement
    const dialog = { showModal: vi.fn() } as unknown as HTMLDialogElement
    const events = vi.fn()
    const requests: string[] = []
    await submitPublicOrder({ form, feedback: { textContent: '' } as HTMLElement, dialog, locale: 'en', onCreated: events,
      request: async url => { requests.push(url); return url === '/api/me'
        ? Response.json({ destinationCountryConfirmed: true })
        : Response.json({ claimCreated: true }, { status: 201 }) } })
    expect(requests).toEqual(['/api/me', '/api/customer/orders'])
    expect(dialog.showModal).not.toHaveBeenCalled()
    expect(events).toHaveBeenCalledOnce()
    expect(events.mock.calls).toEqual([[]])
  })
})
