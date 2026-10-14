import { normalizeWebAcquisition } from './normalization'
import { parseJsonObject, readBoundedBody } from '../http/bounded-body'
import {
  acquisitionDependencies,
  acquisitionTrackingEnabled,
  type AcquisitionDependencies,
  type AcquisitionEnv,
} from './service'

export const ACQUISITION_COOKIE = '__Host-cashly_acq'
export const ACQUISITION_COOKIE_SECONDS = 90 * 24 * 60 * 60
export const ACQUISITION_CAPTURE_BODY_LIMIT = 2048

function acquisitionCookieValue(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const [name, value] = part.trim().split('=', 2)
    if (name === ACQUISITION_COOKIE && value && /^[A-Za-z0-9_-]{43,128}$/u.test(value)) return value
  }
  return null
}

function acquisitionCookie(token: string, maxAge: number): string {
  return `${ACQUISITION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`
}

export async function captureWebAcquisitionRequest(
  request: Request,
  userId: number | null,
  env: AcquisitionEnv,
  overrides?: Partial<AcquisitionDependencies>,
): Promise<{ setCookie: string | null; captured: boolean }> {
  if (!acquisitionTrackingEnabled(env)) return { setCookie: null, captured: false }
  const deps = acquisitionDependencies(env, overrides)
  let token = acquisitionCookieValue(request)
  let setCookie: string | null = null
  if (!token) {
    token = deps.randomToken()
    setCookie = acquisitionCookie(token, ACQUISITION_COOKIE_SECONDS)
  }
  const touch = normalizeWebAcquisition(request.url, request.headers.get('referer'))
  let result = await deps.store.captureWeb(await deps.hashToken(token), userId, touch)
  if (result.resultCode === 'rotate_required') {
    token = deps.randomToken()
    result = await deps.store.captureWeb(await deps.hashToken(token), userId, touch)
    if (result.resultCode !== 'captured') throw new Error('Acquisition cookie rotation failed.')
    setCookie = acquisitionCookie(token, ACQUISITION_COOKIE_SECONDS)
  }
  return { setCookie, captured: true }
}

export async function bindWebAcquisitionFromRequest(
  request: Request,
  userId: number,
  env: AcquisitionEnv,
  overrides?: Partial<AcquisitionDependencies>,
): Promise<string | null> {
  if (!acquisitionTrackingEnabled(env)) return null
  const token = acquisitionCookieValue(request)
  if (!token) return null
  const deps = acquisitionDependencies(env, overrides)
  const result = await deps.store.bindWeb(await deps.hashToken(token), userId)
  return result === 'rotate_required' ? clearAcquisitionCookie() : null
}

export function clearAcquisitionCookie(): string {
  return acquisitionCookie('', 0)
}

export function appendAcquisitionCookie(response: Response, setCookie: string | null): Response {
  if (setCookie) response.headers.append('set-cookie', setCookie)
  return response
}

type CaptureBody = {
  landingPath?: unknown
  referrer?: unknown
  source?: unknown
  medium?: unknown
  campaign?: unknown
  content?: unknown
  term?: unknown
}

export async function captureWebAcquisitionHttp(
  request: Request,
  userId: number | null,
  env: AcquisitionEnv & { CASHLY_WEB_ORIGIN?: string },
  overrides?: Partial<AcquisitionDependencies>,
): Promise<Response> {
  if (!acquisitionTrackingEnabled(env)) return new Response(null, { status: 204 })
  const expectedOrigin = env.CASHLY_WEB_ORIGIN?.trim()
  if (!expectedOrigin || new URL(request.url).origin !== expectedOrigin
    || request.headers.get('origin') !== expectedOrigin) return Response.json({ error: 'invalid_origin' }, { status: 403 })
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return Response.json({ error: 'invalid_request' }, { status: 415 })
  }
  const bounded = await readBoundedBody(request, ACQUISITION_CAPTURE_BODY_LIMIT).catch(() => null)
  if (!bounded?.ok) return Response.json({ error: 'invalid_request' }, { status: bounded ? 413 : 400 })
  const body = parseJsonObject(bounded.bytes) as CaptureBody | null
  const boundedString = (value: unknown, maximum: number): string | null =>
    typeof value === 'string' && value.length <= maximum ? value : null
  const landingPath = boundedString(body?.landingPath, 160)
  if (!body || !landingPath) return Response.json({ error: 'invalid_request' }, { status: 422 })
  const synthetic = new URL(landingPath, expectedOrigin)
  for (const [query, value, maximum] of [
    ['utm_source', body.source, 32], ['utm_medium', body.medium, 32],
    ['utm_campaign', body.campaign, 64], ['utm_content', body.content, 64], ['utm_term', body.term, 64],
  ] as const) {
    const safe = boundedString(value, maximum)
    if (safe) synthetic.searchParams.set(query, safe)
  }
  const forwardedHeaders = new Headers()
  const cookie = request.headers.get('cookie')
  if (cookie) forwardedHeaders.set('cookie', cookie)
  const referrer = boundedString(body.referrer, 2048)
  if (referrer) forwardedHeaders.set('referer', referrer)
  try {
    const captured = await captureWebAcquisitionRequest(
      new Request(synthetic, { headers: forwardedHeaders }), userId, env, overrides,
    )
    return appendAcquisitionCookie(new Response(null, { status: 204 }), captured.setCookie)
  } catch {
    console.warn('Web acquisition bootstrap failed.', { error_category: 'acquisition_storage' })
    return new Response(null, { status: 204 })
  }
}
