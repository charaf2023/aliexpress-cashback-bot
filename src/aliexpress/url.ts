export interface ResolvedAliExpressProduct {
  productId: string
  canonicalUrl: string
}

export type ProductLinkResolutionFailure = 'invalid' | 'temporary'

export class AliExpressProductLinkError extends Error {
  readonly reason: ProductLinkResolutionFailure

  constructor(reason: ProductLinkResolutionFailure) {
    super(reason === 'invalid' ? 'AliExpress product link is invalid.' : 'AliExpress product link could not be resolved.')
    this.name = 'AliExpressProductLinkError'
    this.reason = reason
  }
}

const MAX_REDIRECTS = 5

export function isAliExpressHostname(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'aliexpress.com' || host.endsWith('.aliexpress.com')
}

function parseSafeUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || !isAliExpressHostname(url.hostname) || url.username || url.password) {
      return null
    }
    return url
  } catch {
    return null
  }
}

export function canonicalAliExpressProductUrl(productId: string): string {
  return `https://www.aliexpress.com/item/${productId}.html`
}

export function extractAliExpressProduct(value: string): ResolvedAliExpressProduct | null {
  const url = parseSafeUrl(value)
  if (!url) return null
  const match = url.pathname.match(/^\/item\/([0-9]{10,30})\.html(?:\/)?$/i)
  if (!match) return null
  return { productId: match[1], canonicalUrl: canonicalAliExpressProductUrl(match[1]) }
}

/**
 * Normalize the product destinations supported by Cashly's canonical shopping
 * flow. Direct detail links become a stable product URL; AliExpress's `a.`
 * short links are retained for the existing bounded redirect resolver.
 */
export function normalizeCashlyAliExpressDestination(value: string): string | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!isAliExpressHostname(url.hostname) || url.username || url.password || url.port) return null
  // AliExpress links copied with http are safe to upgrade because the host is
  // allowlisted and the customer flow only uses HTTPS.
  url.protocol = 'https:'
  const direct = extractAliExpressProduct(url.href)
  if (direct) return direct.canonicalUrl
  if (url.hostname.toLowerCase().startsWith('a.')) return url.href
  return null
}

export function isCashlyAliExpressDestination(value: string): boolean {
  return normalizeCashlyAliExpressDestination(value) !== null
}

export function parseAliExpressProductUrl(value: string): URL | null {
  const resolved = extractAliExpressProduct(value)
  if (!resolved) return null
  return new URL(resolved.canonicalUrl)
}

export function isAliExpressProductUrl(value: string): boolean {
  return extractAliExpressProduct(value) !== null
}

export async function resolveAliExpressProductLink(value: string): Promise<ResolvedAliExpressProduct> {
  const direct = extractAliExpressProduct(value)
  if (direct) return direct

  const initial = parseSafeUrl(value)
  if (!initial || !initial.hostname.startsWith('a.')) {
    throw new AliExpressProductLinkError('invalid')
  }

  let current = initial
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const resolved = extractAliExpressProduct(current.href)
    if (resolved) return resolved

    let response: Response
    try {
      response = await fetch(current.href, { method: 'GET', redirect: 'manual' })
    } catch {
      throw new AliExpressProductLinkError('temporary')
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) throw new AliExpressProductLinkError('invalid')
      const next = parseSafeUrl(new URL(location, current).href)
      if (!next) throw new AliExpressProductLinkError('invalid')
      current = next
      continue
    }

    throw new AliExpressProductLinkError('invalid')
  }

  throw new AliExpressProductLinkError('invalid')
}
