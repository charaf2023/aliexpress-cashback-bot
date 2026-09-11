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

function requireAccessIssuer(value: string | undefined): string {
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
