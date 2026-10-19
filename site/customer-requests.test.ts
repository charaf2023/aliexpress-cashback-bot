import { describe, expect, it, vi } from 'vitest'
import { CustomerRequests, ORDERS_FRESH_MS } from './src/customer-requests'

function fixture() {
  let now = 0
  const fetcher = vi.fn(async () => Response.json({ value: 'safe' }))
  const cache = new CustomerRequests(fetcher, () => now)
  cache.setScope('verified-session-A', 'en')
  return { cache, fetcher, advance: () => { now += ORDERS_FRESH_MS + 1 } }
}

describe('private browser GET coordinator', () => {
  it('fetches first visit, reuses navigation, and refetches stale Orders', async () => {
    const { cache, fetcher, advance } = fixture()
    await cache.get('/api/customer/orders')
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(1)
    advance()
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('isolates page, limit and detail variants', async () => {
    const { cache, fetcher } = fixture()
    for (const path of ['?page=1&limit=5', '?page=2&limit=5', '?page=1&limit=10', '/reference']) await cache.get(`/api/customer/orders${path}`)
    expect(fetcher).toHaveBeenCalledTimes(4)
  })
  it('deduplicates identical simultaneous requests with independently consumable bodies', async () => {
    const { cache, fetcher } = fixture()
    const results = await Promise.all([cache.get('/api/customer/orders'), cache.get('/api/customer/orders')])
    expect(await results[0].json()).toEqual(await results[1].json())
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(cache.metrics.deduplicated).toBe(1)
  })
  it.each(['/api/me', '/api/customer/notifications'])('deduplicates %s in flight without freshness caching', async path => {
    const { cache, fetcher } = fixture()
    await Promise.all([cache.get(path), cache.get(path)])
    expect(fetcher).toHaveBeenCalledTimes(1)
    await cache.get(path)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each(['fr', 'ar'])('isolates locale %s', async locale => {
    const { cache, fetcher } = fixture()
    await cache.get('/api/customer/orders')
    cache.setScope('verified-session-A', locale)
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('does not reuse A data for B or another session of A', async () => {
    const { cache, fetcher } = fixture()
    await cache.get('/api/customer/orders')
    cache.setScope('verified-session-B', 'en')
    await cache.get('/api/customer/orders')
    cache.setScope('verified-session-A-new-login', 'en')
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('clears on logout and identity transitions', async () => {
    const { cache, fetcher } = fixture()
    await cache.get('/api/customer/orders')
    cache.clear()
    cache.setScope('verified-session-A', 'en')
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each([401, 403, 503])('clears on session failure %s', async status => {
    const { cache, fetcher } = fixture()
    await cache.get('/api/customer/orders')
    fetcher.mockResolvedValueOnce(new Response(null, { status }))
    await cache.get('/api/me')
    cache.setScope('verified-session-A', 'en')
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it.each(['/api/customer/orders', '/api/customer/withdrawals', '/api/customer/replacements/id'])('invalidates Orders on successful local %s', async path => {
    const { cache, fetcher } = fixture()
    await cache.get('/api/customer/orders')
    cache.mutationSucceeded(path)
    await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each(['/api/customer/dashboard', '/api/customer/cashback', '/api/customer/withdrawal-options', '/api/customer/withdrawals'])('does not freshness-cache financial endpoint %s', async path => {
    const { cache, fetcher } = fixture()
    await cache.get(path); await cache.get(path)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('rejects in-flight A result after switching to B', async () => {
    let complete!: (response: Response) => void
    const cache = new CustomerRequests(() => new Promise(resolve => { complete = resolve }))
    cache.setScope('A', 'en')
    const old = cache.get('/api/customer/orders')
    cache.setScope('B', 'en')
    complete(Response.json({ owner: 'A' }))
    await expect(old).rejects.toThrow('Customer context changed')
  })
  it('does not cache without a verified server scope', async () => {
    const { cache, fetcher } = fixture()
    cache.clear()
    await cache.get('/api/customer/orders'); await cache.get('/api/customer/orders')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
