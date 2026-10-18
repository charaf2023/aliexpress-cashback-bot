import { readBoundedBody } from '../http/bounded-body'

export type PromoMediaKind = 'hero' | 'product' | 'category' | 'tile'
export interface PromoMediaEnv { PROMO_MEDIA?: R2Bucket }

const MAX_HERO_BYTES = 8 * 1024 * 1024
const MAX_OTHER_BYTES = 4 * 1024 * 1024
const mediaPath = /^\/media\/promotions\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.(jpg|png|webp)$/

/** Resolve a validated first-party media URL to its canonical private R2 key. */
export function promoMediaObjectKey(path: string): string | null {
  const match = mediaPath.exec(path)
  return match ? `promotions/${match[1]}.${match[2]}` : null
}

/** Derive the only content type allowed for a generated promotion media path. */
export function promoMediaContentType(path: string): string | null {
  const match = mediaPath.exec(path)
  if (!match) return null
  return match[2] === 'jpg' ? 'image/jpeg' : `image/${match[2]}`
}

export function promoMediaKind(value: string | null): PromoMediaKind | null {
  return value === 'hero' || value === 'product' || value === 'category' || value === 'tile' ? value : null
}

function actualImageType(bytes: Uint8Array): { mime: string; extension: string } | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e
    && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mime: 'image/png', extension: 'png' }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', extension: 'jpg' }
  }
  if (bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF'
    && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP') {
    return { mime: 'image/webp', extension: 'webp' }
  }
  return null
}

export async function uploadPromoMedia(request: Request, bucket: R2Bucket | undefined): Promise<Response> {
  if (!bucket) return Response.json({ error: 'media_unavailable' }, { status: 503 })
  const kind = promoMediaKind(request.headers.get('x-promo-media-kind'))
  if (!kind) return Response.json({ error: 'invalid_media_kind' }, { status: 400 })
  const declaredType = request.headers.get('content-type')?.toLowerCase()
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(declaredType ?? '')) {
    return Response.json({ error: 'unsupported_media_type' }, { status: 415 })
  }
  const limit = kind === 'hero' ? MAX_HERO_BYTES : MAX_OTHER_BYTES
  const body = await readBoundedBody(request, limit).catch(() => null)
  if (!body) return Response.json({ error: 'invalid_image' }, { status: 400 })
  if (!body.ok) return Response.json({ error: 'payload_too_large' }, { status: 413 })
  const actual = actualImageType(body.bytes)
  if (!actual || actual.mime !== declaredType) return Response.json({ error: 'invalid_image' }, { status: 415 })
  const key = `promotions/${crypto.randomUUID()}.${actual.extension}`
  await bucket.put(key, body.bytes, { httpMetadata: { contentType: actual.mime } })
  return Response.json({ path: `/media/${key}`, contentType: actual.mime, bytes: body.bytes.byteLength }, {
    status: 201,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  })
}

export async function getPromoMedia(path: string, bucket: R2Bucket | undefined): Promise<Response> {
  const key = promoMediaObjectKey(path)
  const expected = promoMediaContentType(path)
  if (!key || !expected) return new Response('Not found', { status: 404 })
  if (!bucket) return new Response('Media unavailable', { status: 503 })
  const object = await bucket.get(key)
  if (!object) return new Response('Not found', { status: 404 })
  if (object.httpMetadata?.contentType !== expected) return new Response('Not found', { status: 404 })
  return new Response(object.body, { headers: {
    'content-type': expected,
    'content-length': String(object.size),
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  } })
}
