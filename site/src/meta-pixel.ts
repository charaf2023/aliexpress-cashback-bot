import { publicRoutes } from './public-pages-content'

export const META_PIXEL_ID = '1802060247620880'

type PixelCall = [string, ...(string | boolean)[]]
type PixelFunction = ((...args: PixelCall) => void) & { queue?: PixelCall[]; callMethod?: (...args: PixelCall) => void; loaded?: boolean; version?: string }
type PixelWindow = Window & { fbq?: PixelFunction; _fbq?: PixelFunction }

// Static route allowlist excludes order-detail URLs and every auth callback.
const safePaths = new Set<string>([
  ...publicRoutes,
  '/app', '/app/deals', '/app/balance', '/app/shop', '/app/orders/add',
  '/app/orders', '/app/cashback', '/app/withdrawals', '/app/notifications',
  '/app/support', '/app/account',
])
const initializedWindows = new WeakSet<Window>()

function safePageUrl(href: string): string | null {
  let url: URL
  try { url = new URL(href) } catch { return null }
  const path = url.pathname.length > 1 && url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname
  if (!safePaths.has(path) || url.hash) return null
  // The standard PageView includes the document URL. Never expose private
  // references, destination data, or arbitrary query strings to Meta.
  for (const [key, value] of url.searchParams) {
    if (key !== 'fbclid' || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) return null
  }
  return url.href
}

export function createMetaPageViewTracker(pixelWindow: PixelWindow, pixelDocument: Document, enabled: boolean): () => void {
  let lastPageUrl: string | null = null
  return () => {
    if (!enabled) return
    const pageUrl = safePageUrl(pixelWindow.location.href)
    if (!pageUrl || pageUrl === lastPageUrl) return
    // A same-origin document referrer may contain a private route or query.
    if (pixelDocument.referrer) {
      try {
        const referrer = new URL(pixelDocument.referrer)
        if (referrer.origin === pixelWindow.location.origin && !safePageUrl(referrer.href)) return
      } catch { return }
    }
    if (!initializedWindows.has(pixelWindow)) {
      if (!pixelWindow.fbq) {
        const pixel: PixelFunction = ((...args: PixelCall) => {
          if (pixel.callMethod) pixel.callMethod(...args)
          else pixel.queue!.push(args)
        }) as PixelFunction
        pixel.queue = []
        pixel.loaded = true
        pixel.version = '2.0'
        pixelWindow.fbq = pixel
        pixelWindow._fbq = pixel
        const script = pixelDocument.createElement('script')
        script.async = true
        script.src = 'https://connect.facebook.net/en_US/fbevents.js'
        pixelDocument.head.appendChild(script)
      }
      // Disable automatic event configuration: Stage 0.1 emits PageView only.
      pixelWindow.fbq('set', 'autoConfig', false, META_PIXEL_ID)
      pixelWindow.fbq('init', META_PIXEL_ID)
      initializedWindows.add(pixelWindow)
    }
    pixelWindow.fbq!('track', 'PageView')
    lastPageUrl = pageUrl
  }
}

let websiteTracker: (() => void) | null = null
export function trackMetaPageView(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  websiteTracker ??= createMetaPageViewTracker(window as PixelWindow, document, import.meta.env.PROD)
  websiteTracker()
}
