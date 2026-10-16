import { readBoundedBody } from '../http/bounded-body'
import type { PromotionContent } from './model'
import { activePromotionContent } from './model'

const GRANT_SECONDS = 120
const SESSION_SECONDS = 15 * 60
const COOKIE = '__Host-cashly_promo_preview'
const tokenPattern = /^[0-9a-f]{64}$/

function randomToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function keyFor(prefix: 'grants' | 'sessions', token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `preview/${prefix}/${hash}`
}

export async function issuePromotionPreview(bucket: R2Bucket | undefined, content: PromotionContent, at = new Date()): Promise<{ token: string; expiresAt: string }> {
  if (!bucket) throw new Error('Promotion media storage is unavailable.')
  const token = randomToken()
  const expiresAt = new Date(at.getTime() + GRANT_SECONDS * 1000).toISOString()
  await bucket.put(await keyFor('grants', token), JSON.stringify({
    expiresAt,
    content: activePromotionContent(content, at.toISOString(), true),
  }), { httpMetadata: { contentType: 'application/json' } })
  return { token, expiresAt }
}

export async function redeemPromotionPreview(request: Request, bucket: R2Bucket | undefined, at = new Date()): Promise<Response> {
  if (!bucket) return Response.json({ error: 'preview_unavailable' }, { status: 503 })
  if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/x-www-form-urlencoded') {
    return Response.json({ error: 'invalid_request' }, { status: 400 })
  }
  const body = await readBoundedBody(request, 512).catch(() => null)
  if (!body?.ok) return Response.json({ error: 'invalid_request' }, { status: 400 })
  const form = new URLSearchParams(new TextDecoder().decode(body.bytes))
  const token = form.get('token')
  if (!token || !tokenPattern.test(token) || form.size !== 1) return Response.json({ error: 'invalid_request' }, { status: 400 })
  const key = await keyFor('grants', token)
  const grant = await bucket.get(key)
  if (!grant) return Response.json({ error: 'preview_denied' }, { status: 403 })
  let payload: { expiresAt: string; content: ReturnType<typeof activePromotionContent> }
  try { payload = JSON.parse(await grant.text()) as typeof payload }
  catch { return Response.json({ error: 'preview_denied' }, { status: 403 }) }
  if (!Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= at.getTime() || !payload.content) {
    return Response.json({ error: 'preview_denied' }, { status: 403 })
  }
  // Conditional replacement atomically consumes the grant, including concurrent redemptions.
  const consumed = await bucket.put(key, JSON.stringify({ consumed: true }), {
    onlyIf: { etagMatches: grant.etag },
    httpMetadata: { contentType: 'application/json' },
  })
  if (!consumed) return Response.json({ error: 'preview_denied' }, { status: 403 })
  const sessionToken = randomToken()
  await bucket.put(await keyFor('sessions', sessionToken), JSON.stringify({
    expiresAt: new Date(at.getTime() + SESSION_SECONDS * 1000).toISOString(), content: payload.content,
  }), { httpMetadata: { contentType: 'application/json' } })
  return new Response(null, { status: 303, headers: {
    location: '/app',
    'set-cookie': `${COOKIE}=${sessionToken}; Max-Age=${SESSION_SECONDS}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer',
  } })
}

export async function readPromotionPreview(request: Request, bucket: R2Bucket | undefined, at = new Date()) {
  if (!bucket) return null
  const token = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`))?.[1]
  if (!token) return null
  const session = await bucket.get(await keyFor('sessions', token))
  if (!session) return null
  try {
    const payload = JSON.parse(await session.text()) as { expiresAt: string; content: ReturnType<typeof activePromotionContent> }
    if (!Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= at.getTime() || !payload.content) return null
    return { generatedAt: at.toISOString(), preview: true, campaign: { content: payload.content } }
  } catch { return null }
}
