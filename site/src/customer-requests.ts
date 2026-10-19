export const ORDERS_FRESH_MS = 45_000
const VERSION = 'orders-ui-v1'

/** Memory only. Scope is supplied by a freshly authenticated /api/me response. */
export class CustomerRequests {
  private scope = ''
  private generation = 0
  private values = new Map<string, { response: Response; expires: number }>()
  private pending = new Map<string, Promise<Response>>()
  readonly metrics = { requests: 0, hits: 0, deduplicated: 0 }
  constructor(private transport: typeof fetch = (input, init) => fetch(input, init), private now = Date.now) {}

  clear(): void {
    this.generation++
    this.scope = ''
    this.values.clear()
    this.pending.clear()
  }

  setScope(scope: string, locale: string): void {
    const next = scope ? `${scope}:${locale}` : ''
    if (next !== this.scope) { this.clear(); this.scope = next }
  }

  invalidateOrders(): void {
    // Fence in-flight requests as well as completed entries.
    this.generation++
    this.values.clear()
    this.pending.clear()
  }

  mutationSucceeded(path: string): void {
    if (/^\/api\/customer\/(orders|withdrawals|replacements)(\/|$)/.test(path)) this.invalidateOrders()
    if (/^\/api\/customer\/(locale|country)$/.test(path) || path.startsWith('/auth/')) this.clear()
  }

  async get(path: string): Promise<Response> {
    const generation = this.generation
    const url = new URL(path, 'https://cashly.invalid')
    url.searchParams.sort()
    const orders = /^\/api\/customer\/orders(?:\/|$)/.test(url.pathname)
    const key = `${this.scope}:${VERSION}:${url.pathname}${url.search}`
    const cached = this.values.get(key)
    if (orders && this.scope && cached && cached.expires > this.now()) {
      this.metrics.hits++
      return cached.response.clone()
    }
    let request = this.pending.get(key)
    if (request) this.metrics.deduplicated++
    else {
      this.metrics.requests++
      request = this.transport(path, { credentials: 'same-origin', cache: 'no-store' }).then(response => {
        if (generation !== this.generation) throw new Error('Customer context changed')
        if (response.status === 401 || response.status === 403 || (path === '/api/me' && !response.ok)) this.clear()
        if (orders && this.scope && response.ok && generation === this.generation) {
          if (this.values.size >= 30) this.values.delete(this.values.keys().next().value!)
          this.values.set(key, { response: response.clone(), expires: this.now() + ORDERS_FRESH_MS })
        }
        return response
      })
      this.pending.set(key, request)
    }
    try {
      const response = await request
      if (response.ok && generation !== this.generation) throw new Error('Customer context changed')
      return response.clone()
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key)
    }
  }
}

export const customerRequests = new CustomerRequests()
