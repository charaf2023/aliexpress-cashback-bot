import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderPublicShop, renderPublicShopResult, renderShopEstimate, submitPublicShop } from './src/public-shop'
import { renderHomepage } from './src/homepage'

afterEach(() => vi.unstubAllGlobals())

describe('public homepage shopping card', () => {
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
    expect(html).toContain('href="/app/"')
    expect(html).toContain('data-public-copy-url')
    expect(renderPublicShopResult('en', { offers: [{ url: 'https://evil.example/' }], indicativePriceUsd: '12.50' })).toBe('')
    expect(renderPublicShopResult('en', { offers: [{ url: 'https://s.click.aliexpress.com/e/_safe' }], indicativePriceUsd: '<script>' })).not.toContain('<script>')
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
    expect(result.innerHTML).toContain('href="/app/"')
  })
})
