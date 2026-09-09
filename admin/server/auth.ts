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
}

type JwtKeyResolver = Parameters<typeof jwtVerify>[1]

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
  const resolver = keyResolver ?? createRemoteJWKSet(
    new URL('/cdn-cgi/access/certs', `${issuer}/`),
  )
  const { payload } = await jwtVerify(token, resolver, {
    issuer,
    audience,
  })
  return identityFromPayload(payload)
}
