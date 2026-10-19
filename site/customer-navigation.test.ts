import { afterEach, describe, expect, it, vi } from 'vitest'
import { initializeCustomerApp } from './src/customer-app'
import { customerRequests } from './src/customer-requests'

function browser() {
  const events = new Map<string, (event: unknown) => void>()
  const root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [],
    addEventListener: (name: string, handler: (event: unknown) => void) => events.set(name, handler) } as unknown as HTMLElement
  vi.stubGlobal('location', new URL('https://cash-ly.com/app/orders'))
  vi.stubGlobal('document', { documentElement: {}, querySelector: () => null, addEventListener: vi.fn(), referrer: '' })
  vi.stubGlobal('window', { addEventListener: vi.fn(), scrollTo: vi.fn(), localStorage: { getItem: () => null },
    matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
  vi.stubGlobal('history', { pushState: (_state: unknown, _title: string, url: URL) => vi.stubGlobal('location', url) })
  let scope = 'session-A'
  const transport = vi.fn(async (path: string) => {
    if (path === '/api/me') return Response.json({ authenticated: true, locale: 'en', cacheScope: scope,
      destinationCountryCode: 'DZ', destinationCountryConfirmed: true, unreadNotificationCount: 0 })
    if (path.startsWith('/api/customer/orders')) return Response.json({ items: [], page: 1, totalPages: 1, total: 0 })
    if (path === '/api/acquisition/capture') return new Response(null, { status: 204 })
    throw new Error(`Unexpected endpoint ${path}`)
  })
  vi.stubGlobal('fetch', transport)
  return { root, transport, switchAccount: () => { scope = 'session-B' }, events }
}

afterEach(() => { customerRequests.clear(); vi.unstubAllGlobals() })

describe('customer navigation request integration', () => {
  it.each(['/app/support', '/app/support/10000000-0000-0000-0000-000000000001'])('retired %s loads only session data, never support data', async route => {
    const { root, transport } = browser()
    await initializeCustomerApp(root, route)
    expect(transport.mock.calls.map(([path]) => path)).toEqual(['/api/me'])
    expect(root.innerHTML).toContain('https://t.me/AliCashbackDZBot')
    expect(root.innerHTML).not.toMatch(/data-support-(create|reply|live)/)
  })

  it('reuses Orders on return, but revalidates session on every navigation', async () => {
    const { root, transport } = browser()
    await initializeCustomerApp(root, '/app/orders')
    await initializeCustomerApp(root, '/app/shop')
    await initializeCustomerApp(root, '/app/orders')
    expect(transport.mock.calls.filter(([path]) => path === '/api/customer/orders')).toHaveLength(1)
    expect(transport.mock.calls.filter(([path]) => path === '/api/me')).toHaveLength(3)
    expect(root.innerHTML).toContain('customer-layout')
  })
  it.each(['/app/shop', '/app/orders/add'])('%s needs only /api/me, not an account composite', async route => {
    const { root, transport } = browser()
    await initializeCustomerApp(root, route)
    expect(transport.mock.calls.map(([path]) => path)).toEqual(['/api/me'])
    expect(root.innerHTML).toContain(route === '/app/shop' ? 'data-shop-form' : 'data-order-claim-form')
  })
  it('does not reuse Orders when the verified server session changes', async () => {
    const { root, transport, switchAccount } = browser()
    await initializeCustomerApp(root, '/app/orders')
    switchAccount()
    await initializeCustomerApp(root, '/app/orders')
    expect(transport.mock.calls.filter(([path]) => path === '/api/customer/orders')).toHaveLength(2)
  })
  it('ordinary internal clicks retain memory and still capture acquisition', async () => {
    const { root, transport, events } = browser()
    await initializeCustomerApp(root, '/app/orders')
    const preventDefault = vi.fn()
    const link = { href: 'https://cash-ly.com/app/shop', target: '', hasAttribute: () => false }
    events.get('click')!({ target: { closest: () => link }, button: 0, preventDefault })
    await vi.waitFor(() => expect(root.innerHTML).toContain('data-shop-form'))
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(transport.mock.calls.filter(([path]) => path === '/api/acquisition/capture')).toHaveLength(1)
    link.href = 'https://cash-ly.com/app/orders'
    events.get('click')!({ target: { closest: () => link }, button: 0, preventDefault })
    await vi.waitFor(() => expect(location.pathname).toBe('/app/orders'))
    await vi.waitFor(() => expect(transport.mock.calls.filter(([path]) => path === '/api/me')).toHaveLength(3))
    await vi.waitFor(() => {
      expect(root.innerHTML).not.toContain('customer-loading')
      expect(root.innerHTML).not.toContain('data-shop-form')
    })
    expect(transport.mock.calls.filter(([path]) => path === '/api/customer/orders')).toHaveLength(1)
  })
})
