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

const CASHLY_PROMOTION_DESTINATION_HOSTS = new Set([
  'aliexpress.com',
  'www.aliexpress.com',
  'a.aliexpress.com',
  's.click.aliexpress.com',
])

export function extractAliExpressProduct(value: string): ResolvedAliExpressProduct | null {
  const url = parseSafeUrl(value)
  if (!url) return null
  const match = url.pathname.match(/^\/item\/([0-9]{10,30})\.html(?:\/)?$/i)
  if (!match) return null
  return { productId: match[1], canonicalUrl: canonicalAliExpressProductUrl(match[1]) }
}

/**
 * Validate and retain an Owner/provider-approved AliExpress destination.
 * Promotion destinations intentionally do not use the product-ID resolver:
 * short and affiliate URLs (including their query parameters) are meaningful
 * customer destinations and must remain unchanged.
 */
export function preserveCashlyAliExpressDestination(value: string): string | null {
  const destination = value.trim()
  if (!destination || destination.length > 2048 || /[\u0000-\u001f\u007f]/.test(destination)) return null
  let url: URL
  try {
    url = new URL(destination)
  } catch {
    return null
  }
  if (url.protocol !== 'https:'
    || !CASHLY_PROMOTION_DESTINATION_HOSTS.has(url.hostname.toLowerCase())
    || url.username || url.password || url.port) return null
  return destination
}

export function isCashlyAliExpressDestination(value: string): boolean {
  return preserveCashlyAliExpressDestination(value) !== null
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
