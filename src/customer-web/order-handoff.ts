import { configuredRequestOrigin, cookieValue, hostCookie, clearHostCookie, resolveCustomerMutation } from '../auth/http'
import { requireCustomerWebOrigin, type CustomerAuthEnv } from '../auth/config'
import { parseAliExpressOrderId } from '../aliexpress/order-id'
import { parseJsonObject, readBoundedBody } from '../http/bounded-body'
import { applyApplicationRateLimit, applicationRateLimitResponse, type PhaseARateLimitEnv } from '../abuse/rate-limit'
import { postCustomerOrderClaim, type CustomerActionHttpEnv } from './actions-http'
import { verifyPublicTurnstile, type PublicTurnstileEnv } from './turnstile'

const COOKIE = '__Host-cashly_pending_order'
const LIFETIME_SECONDS = 15 * 60
const PURPOSE = new TextEncoder().encode('cashly-pending-order-v1')
type HandoffEnv = CustomerActionHttpEnv & PublicTurnstileEnv & PhaseARateLimitEnv

function json(body: object, status: number): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(value)) return null
  try { return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0)) }
  catch { return null }
}

async function handoffKey(env: CustomerAuthEnv): Promise<CryptoKey> {
  const secret = env.GOOGLE_OIDC_CLIENT_SECRET
  if (!secret || secret.length < 16) throw new Error('handoff_unavailable')
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: PURPOSE, info: PURPOSE }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

async function seal(orderId: string, env: CustomerAuthEnv, now: number): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const payload = new Uint8Array(5 + orderId.length)
  payload[0] = 1
  new DataView(payload.buffer).setUint32(1, Math.floor(now / 1000) + LIFETIME_SECONDS)
  payload.set(new TextEncoder().encode(orderId), 5)
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: PURPOSE },
    await handoffKey(env), payload))
  const token = new Uint8Array(iv.length + encrypted.length)
  token.set(iv); token.set(encrypted, iv.length)
  return base64url(token)
}

async function unseal(token: string, env: CustomerAuthEnv, now: number): Promise<string | null> {
  const bytes = decodeBase64url(token)
  if (!bytes || bytes.length < 43) return null
  try {
    const payload = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12),
      additionalData: PURPOSE }, await handoffKey(env), bytes.slice(12)))
    if (payload[0] !== 1 || payload.length < 15 || payload.length > 35
      || new DataView(payload.buffer).getUint32(1) <= Math.floor(now / 1000)) return null
    const orderId = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(payload.slice(5))
    return parseAliExpressOrderId(orderId) === orderId ? orderId : null
  } catch { return null }
}

/** Anonymous step only stores an encrypted, short-lived browser handoff; it never creates a claim. */
export async function postPublicPendingOrder(request: Request, env: HandoffEnv, now = Date.now()): Promise<Response> {
  let origin: string
  try { origin = requireCustomerWebOrigin(env) } catch { return json({ error: 'unavailable' }, 503) }
  if (!configuredRequestOrigin(request, origin) || request.headers.get('origin') !== origin) return json({ error: 'invalid_origin' }, 403)
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return json({ error: 'invalid_request' }, 415)
  let bounded: Awaited<ReturnType<typeof readBoundedBody>>
  try { bounded = await readBoundedBody(request, 3072) } catch { return json({ error: 'invalid_request' }, 400) }
  if (!bounded.ok) return json({ error: 'payload_too_large' }, 413)
  const body = parseJsonObject(bounded.bytes)
  const orderId = body && Object.keys(body).every(key => key === 'orderId' || key === 'turnstileToken')
    && typeof body.orderId === 'string'
    ? parseAliExpressOrderId(body.orderId) : null
  if (!orderId) return json({ error: 'invalid_order_id' }, 422)
  if (typeof body?.turnstileToken !== 'string' || body.turnstileToken.length < 1
    || body.turnstileToken.length > 2048) return json({ error: 'verification_required' }, 403)
  const sourceIp = request.headers.get('cf-connecting-ip')?.trim()
  const identity = sourceIp && sourceIp.length <= 64 && /^[0-9a-f:.]+$/i.test(sourceIp) ? sourceIp : 'unknown'
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
  const subject = `pending-order:${base64url(new Uint8Array(digest))}`
  const limited = await applyApplicationRateLimit({ category: 'order_claim', subject,
    burst: env.ORDER_CLAIM_BURST_LIMITER, minute: env.ORDER_CLAIM_MINUTE_LIMITER })
  if (limited !== 'allowed') return applicationRateLimitResponse(limited)
  if (!await verifyPublicTurnstile(body?.turnstileToken, 'pending_order', request, env)) {
    return json({ error: 'verification_required' }, 403)
  }
  try {
    const token = await seal(orderId, env, now)
    const response = json({ pending: true }, 202)
    response.headers.append('set-cookie', hostCookie(COOKIE, token, LIFETIME_SECONDS, true, 'Lax'))
    return response
  } catch { return json({ error: 'unavailable' }, 503) }
}

/** Actual mutation delegates to the existing authenticated, CSRF-guarded order-claim boundary. */
export async function postCustomerPendingOrderResume(request: Request, env: HandoffEnv, now = Date.now()): Promise<Response> {
  const auth = await resolveCustomerMutation(request, env)
  if (!auth.ok) return json({ error: auth.error }, auth.error === 'unauthenticated' ? 401 : auth.error === 'authentication_unavailable' ? 503 : 403)
  if (!auth.session.destinationCountryConfirmed) return json({ error: 'destination_required' }, 409)
  const token = cookieValue(request, COOKIE)
  if (!token) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
  const orderId = await unseal(token, env, now)
  if (!orderId) {
    const response = json({ error: 'pending_order_expired' }, 410)
    response.headers.append('set-cookie', clearHostCookie(COOKIE, true, 'Lax'))
    return response
  }
  const claimRequest = new Request(new URL('/api/customer/orders', request.url), { method: 'POST', headers: {
    origin: request.headers.get('origin') ?? '', cookie: request.headers.get('cookie') ?? '',
    'x-csrf-token': request.headers.get('x-csrf-token') ?? '', 'content-type': 'application/json',
  }, body: JSON.stringify({ orderId }) })
  const result = await postCustomerOrderClaim(claimRequest, env)
  if ([200, 201, 409, 422].includes(result.status)) result.headers.append('set-cookie', clearHostCookie(COOKIE, true, 'Lax'))
  return result
}
