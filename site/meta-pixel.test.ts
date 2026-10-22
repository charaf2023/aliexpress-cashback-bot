import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createMetaPageViewTracker, META_PIXEL_ID } from './src/meta-pixel'

function harness(initialUrl = 'https://cash-ly.com/', enabled = true) {
  const appended: HTMLScriptElement[] = []
  const pixelWindow = { location: new URL(initialUrl) } as unknown as Window
  const pixelDocument = {
    referrer: '',
    createElement: () => ({ async: false, src: '' }),
    head: { appendChild: (script: HTMLScriptElement) => { appended.push(script) } },
  } as unknown as Document
  const track = createMetaPageViewTracker(pixelWindow, pixelDocument, enabled)
  const calls = () => (pixelWindow as Window & { fbq?: { queue?: unknown[][] } }).fbq?.queue ?? []
  const navigate = (url: string) => { (pixelWindow as unknown as { location: URL }).location = new URL(url) }
  return { track, calls, navigate, appended, pixelWindow }
}

describe('Meta Pixel Stage 0.1', () => {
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

  it('is present only in Website, with no Admin bundle entry or custom events', () => {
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
    expect(headers).toContain("script-src 'self' https://connect.facebook.net;")
    expect(headers).toContain("connect-src 'self' https://www.facebook.com;")
    expect(pixel).not.toMatch(/CompleteRegistration|Purchase|Lead|CashbackLinkGenerated|CashbackRefAdded/)
  })
})
