import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose'
import type { GoogleAuthConfig } from './config'
import { sha256Base64Url, timingSafeEqualText } from './crypto'

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'] as const
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

export type VerifiedGoogleIdentity = {
  subject: string
  email: string | null
  emailVerified: boolean
}

export class GoogleOidcError extends Error {
  constructor(public readonly category: 'provider_unavailable' | 'invalid_response' | 'invalid_token') {
    super(`Google OIDC ${category}.`)
  }
}

export function buildGoogleAuthorizationUrl(input: {
  config: GoogleAuthConfig
  state: string
  nonce: string
  codeChallenge: string
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.searchParams.set('client_id', input.config.clientId)
  url.searchParams.set('redirect_uri', input.config.callbackUrl)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid email profile')
  url.searchParams.set('state', input.state)
  url.searchParams.set('nonce', input.nonce)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

export async function exchangeGoogleAuthorizationCode(
  config: GoogleAuthConfig,
  code: string,
  verifier: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let response: Response
  try {
    response = await fetcher(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: config.callbackUrl,
        client_id: config.clientId, client_secret: config.clientSecret, code_verifier: verifier,
      }),
    })
  } catch { throw new GoogleOidcError('provider_unavailable') }
  if (!response.ok) throw new GoogleOidcError('invalid_response')
  let body: unknown
  try { body = await response.json() } catch { throw new GoogleOidcError('invalid_response') }
  const idToken = typeof body === 'object' && body !== null && 'id_token' in body
    && typeof body.id_token === 'string' ? body.id_token : null
  if (!idToken || idToken.length > 16_384) throw new GoogleOidcError('invalid_response')
  return idToken
}

export async function verifyGoogleIdToken(input: {
  idToken: string
  clientId: string
  expectedNonceHash: string
  flowCreatedAt: Date
  now: Date
  verificationKey?: CryptoKey
}): Promise<VerifiedGoogleIdentity> {
  try {
    const { payload } = await jwtVerify(input.idToken, input.verificationKey ?? googleJwks, {
      issuer: [...GOOGLE_ISSUERS], audience: input.clientId, algorithms: ['RS256'],
      clockTolerance: 5, currentDate: input.now,
    })
    if (typeof payload.iat !== 'number'
      || payload.iat * 1000 < input.flowCreatedAt.getTime() - 60_000
      || payload.iat * 1000 > input.now.getTime() + 5_000
      || typeof payload.nonce !== 'string'
      || !timingSafeEqualText(await sha256Base64Url(payload.nonce), input.expectedNonceHash)
      || typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 255) {
      throw new GoogleOidcError('invalid_token')
    }
    const email = typeof payload.email === 'string' && payload.email.length <= 320
      ? payload.email : null
    return { subject: payload.sub, email, emailVerified: payload.email_verified === true }
  } catch (error) {
    if (error instanceof GoogleOidcError) throw error
    if (error instanceof joseErrors.JOSEError) throw new GoogleOidcError('invalid_token')
    throw new GoogleOidcError('provider_unavailable')
  }
}

export const googleOidcMetadata = {
  issuers: GOOGLE_ISSUERS,
  tokenEndpoint: GOOGLE_TOKEN_URL,
  scopes: ['openid', 'email', 'profile'] as const,
} as const
