import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
} from 'jose'

export interface AccessConfig {
  CF_ACCESS_TEAM_DOMAIN?: string
  CF_ACCESS_AUD?: string
}

export interface AccessIdentity {
  email: string | null
  subject: string | null
  groups: string[]
  issuedAt: number | null
}

type FullAccessIdentityFetcher = typeof fetch

export interface RecentAccessAuthentication {
  authenticatedAt: number
}

type AccessIdentityFetcher = typeof fetch

const RECENT_AUTH_MAX_AGE_SECONDS = 5 * 60
const ACCESS_IDENTITY_MAX_BYTES = 32 * 1024

type JwtKeyResolver = Parameters<typeof jwtVerify>[1]
type RemoteJwksFactory = (url: URL) => JwtKeyResolver

const accessKeyResolvers = new Map<string, JwtKeyResolver>()

export function getAccessKeyResolver(
  issuer: string,
  factory: RemoteJwksFactory = createRemoteJWKSet,
): JwtKeyResolver {
  const existing = accessKeyResolvers.get(issuer)
  if (existing) return existing
  const resolver = factory(new URL('/cdn-cgi/access/certs', `${issuer}/`))
  accessKeyResolvers.set(issuer, resolver)
  return resolver
}

export function clearAccessKeyResolverCacheForTests(): void {
  accessKeyResolvers.clear()
}

export function requireAccessIssuer(value: string | undefined): string {
  if (!value?.trim()) throw new Error('Access configuration is missing.')
  const url = new URL(value.trim())
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.cloudflareaccess.com') ||
    url.pathname !== '/'
  ) {
    throw new Error('Access configuration is invalid.')
  }
  return url.origin
}

function authorizationCookie(request: Request): string | null {
  const cookie = request.headers.get('cookie') ?? ''
  const raw = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1]
  if (!raw) return null
  let token: string
  try { token = decodeURIComponent(raw) } catch { return null }
  return token.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    ? token
    : null
}

const ADMIN_ACCESS_ROLES = new Set(['read_only', 'support', 'operations', 'finance'])

/**
 * Access application JWTs can omit IdP groups (or trim custom claims). If the
 * signed token does not contain one of our known staff groups, resolve the
 * complete identity from Access and bind it to the already verified subject.
 * The assertion is never forwarded; only the browser's Access cookie is sent
 * to the official same-team get-identity endpoint.
 */
export async function resolveAccessIdentity(
  request: Request,
  verifiedIdentity: AccessIdentity,
  config: AccessConfig,
  fetcher: FullAccessIdentityFetcher = fetch,
): Promise<AccessIdentity> {
  if (verifiedIdentity.groups.some((group) => ADMIN_ACCESS_ROLES.has(group.trim().toLowerCase()))) return verifiedIdentity
  const cookie = authorizationCookie(request)
  if (!cookie || !verifiedIdentity.subject) return verifiedIdentity
  const issuer = requireAccessIssuer(config.CF_ACCESS_TEAM_DOMAIN)
  const response = await fetcher(new URL('/cdn-cgi/access/get-identity', `${issuer}/`), {
    method: 'GET',
    headers: { Accept: 'application/json', Cookie: `CF_Authorization=${cookie}` },
    cache: 'no-store',
    redirect: 'error',
  })
  const contentLength = Number(response.headers.get('content-length') ?? '0')
  if (!response.ok || (Number.isFinite(contentLength) && contentLength > ACCESS_IDENTITY_MAX_BYTES)) return verifiedIdentity
  const raw = await response.text()
  if (raw.length > ACCESS_IDENTITY_MAX_BYTES) return verifiedIdentity
  let value: unknown
  try { value = JSON.parse(raw) } catch { return verifiedIdentity }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return verifiedIdentity
  const record = value as Record<string, unknown>
  if (record.service_token_status === true) return verifiedIdentity
  const fullSubject = typeof record.user_uuid === 'string' ? record.user_uuid : typeof record.sub === 'string' ? record.sub : null
  if (!fullSubject || fullSubject !== verifiedIdentity.subject) return verifiedIdentity
  if (verifiedIdentity.email && typeof record.email === 'string'
    && record.email.toLowerCase() !== verifiedIdentity.email.toLowerCase()) return verifiedIdentity
  if (!Array.isArray(record.groups)) return verifiedIdentity
  const groups = record.groups.flatMap((group): string[] => {
    if (typeof group === 'string') return [group]
    if (!group || typeof group !== 'object' || Array.isArray(group)) return []
    const name = (group as Record<string, unknown>).name
    return typeof name === 'string' ? [name] : []
  })
  return { ...verifiedIdentity, groups }
}

/**
 * Cloudflare documents the application JWT `iat` as token issuance time, so
 * it is not used as proof of a fresh login. The authenticated get-identity
 * response has a separate `iat` documented as the user's login time. This
 * verifier binds that response back to the already signature-verified JWT
 * subject and fails closed on every missing or ambiguous signal.
 */
export async function verifyRecentAccessAuthentication(
  request: Request,
  identity: AccessIdentity,
  config: AccessConfig,
  options: {
    fetcher?: AccessIdentityFetcher
    nowEpochSeconds?: number
    maximumAgeSeconds?: number
  } = {},
): Promise<RecentAccessAuthentication> {
  const cookie = authorizationCookie(request)
  if (!cookie || !identity.subject) throw new Error('Recent Access authentication is unavailable.')
  const issuer = requireAccessIssuer(config.CF_ACCESS_TEAM_DOMAIN)
  const response = await (options.fetcher ?? fetch)(new URL('/cdn-cgi/access/get-identity', `${issuer}/`), {
    method: 'GET',
    headers: { Accept: 'application/json', Cookie: `CF_Authorization=${cookie}` },
    cache: 'no-store',
    redirect: 'error',
  })
  const contentLength = Number(response.headers.get('content-length') ?? '0')
  if (!response.ok || (Number.isFinite(contentLength) && contentLength > ACCESS_IDENTITY_MAX_BYTES)) {
    throw new Error('Recent Access authentication could not be verified.')
  }
  const raw = await response.text()
  if (raw.length > ACCESS_IDENTITY_MAX_BYTES) throw new Error('Recent Access authentication response is invalid.')
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new Error('Recent Access authentication response is invalid.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Recent Access authentication response is invalid.')
  }
  const record = value as Record<string, unknown>
  if (record.service_token_status === true || record.user_uuid !== identity.subject) {
    throw new Error('Recent Access identity does not match.')
  }
  if (identity.email && typeof record.email === 'string'
    && record.email.toLowerCase() !== identity.email.toLowerCase()) {
    throw new Error('Recent Access identity does not match.')
  }
  const authenticatedAt = record.iat
  if (typeof authenticatedAt !== 'number' || !Number.isSafeInteger(authenticatedAt) || authenticatedAt <= 0) {
    throw new Error('Recent Access authentication timestamp is unavailable.')
  }
  const now = options.nowEpochSeconds ?? Math.floor(Date.now() / 1000)
  const age = now - authenticatedAt
  const maximumAge = options.maximumAgeSeconds ?? RECENT_AUTH_MAX_AGE_SECONDS
  if (age < -30 || age > maximumAge) throw new Error('Recent Access authentication is required.')
  return { authenticatedAt }
}

function requireAccessAudience(value: string | undefined): string {
  const audience = value?.trim()
  if (!audience) throw new Error('Access configuration is missing.')
  return audience
}

function identityFromPayload(payload: JWTPayload): AccessIdentity {
  return {
    email: typeof payload.email === 'string' ? payload.email : null,
    subject: typeof payload.sub === 'string' ? payload.sub : null,
    groups: Array.isArray(payload.groups) ? payload.groups.filter((value): value is string => typeof value === 'string') : [],
    issuedAt: typeof payload.iat === 'number' ? payload.iat : null,
  }
}

export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  keyResolver?: JwtKeyResolver,
): Promise<AccessIdentity> {
  if (!token.trim()) throw new Error('Access token is missing.')
  const issuer = requireAccessIssuer(config.CF_ACCESS_TEAM_DOMAIN)
  const audience = requireAccessAudience(config.CF_ACCESS_AUD)
  const resolver = keyResolver ?? getAccessKeyResolver(issuer)
  const { payload } = await jwtVerify(token, resolver, {
    issuer,
    audience,
  })
  return identityFromPayload(payload)
}
