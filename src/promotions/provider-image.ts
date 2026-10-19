/** Exact provider CDN hosts approved from AliExpress responses. No subdomain wildcards. */
export const PROMOTION_PROVIDER_IMAGE_HOSTS = ['ae01.alicdn.com', 'ae-pic-a1.aliexpress-media.com'] as const

/** Preserve the provider URL, including query parameters, after validation. */
export function approvedPromotionProviderImage(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
      && PROMOTION_PROVIDER_IMAGE_HOSTS.some(host => url.hostname === host)
      && !url.port && !url.username && !url.password ? value : null
  } catch {
    return null
  }
}
