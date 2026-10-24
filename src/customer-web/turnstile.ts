import { requireCustomerWebOrigin, type CustomerAuthEnv } from '../auth/config'

export type PublicTurnstileEnv = CustomerAuthEnv & { TURNSTILE_SECRET?: string }
export type PublicTurnstileAction = 'public_shop' | 'pending_order'

/** Siteverify is the sole authority; client-provided flags never authorize an action. */
export async function verifyPublicTurnstile(
  token: unknown, action: PublicTurnstileAction, request: Request, env: PublicTurnstileEnv,
  verifyFetch: typeof fetch = fetch,
): Promise<boolean> {
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048
    || !env.TURNSTILE_SECRET) return false
  let hostname: string
  try { hostname = new URL(requireCustomerWebOrigin(env)).hostname } catch { return false }
  try {
    const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token })
    const ip = request.headers.get('cf-connecting-ip')?.trim()
    if (ip && ip.length <= 64 && /^[0-9a-f:.]+$/i.test(ip)) body.set('remoteip', ip)
    const response = await verifyFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body, signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return false
    const result: unknown = await response.json()
    return typeof result === 'object' && result !== null && 'success' in result && result.success === true
      && 'action' in result && result.action === action
      && 'hostname' in result && result.hostname === hostname
  } catch { return false }
}
