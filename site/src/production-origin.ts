export const CASHLY_PRODUCTION_ORIGIN = 'https://cash-ly.com' as const

export function canonicalUrl(pathname: string): string {
  const normalized = pathname === '/' ? '/' : `/${pathname.replace(/^\/+|\/+$/g, '')}`
  return new URL(normalized, CASHLY_PRODUCTION_ORIGIN).toString()
}
