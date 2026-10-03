import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose'
import type { CustomerAuthConfig } from './config'
import { sha256Base64Url, timingSafeEqualText } from './crypto'

const TELEGRAM_ISSUER = 'https://oauth.telegram.org'
const TELEGRAM_TOKEN_URL = 'https://oauth.telegram.org/token'
const telegramJwks = createRemoteJWKSet(
  new URL('https://oauth.telegram.org/.well-known/jwks.json'),
)

export type VerifiedTelegramIdentity = {
  subject: string
  telegramUserId: string
  username: string | null
}

export class TelegramOidcError extends Error {
  constructor(
    public readonly category: 'provider_unavailable' | 'invalid_response' | 'invalid_token',
  ) {
    super(`Telegram OIDC ${category}.`)
  }
}

function basicAuthorization(clientId: string, clientSecret: string): string {
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `Basic ${btoa(binary)}`
}

export function buildTelegramAuthorizationUrl(input: {
  config: CustomerAuthConfig
  state: string
  nonce: string
  codeChallenge: string
}): string {
  const url = new URL('https://oauth.telegram.org/auth')
  url.searchParams.set('client_id', input.config.clientId)
  url.searchParams.set('redirect_uri', input.config.callbackUrl)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid profile')
  url.searchParams.set('state', input.state)
  url.searchParams.set('nonce', input.nonce)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

export async function exchangeTelegramAuthorizationCode(
  config: CustomerAuthConfig,
  code: string,
  verifier: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let response: Response
  try {
    response = await fetcher(TELEGRAM_TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: basicAuthorization(config.clientId, config.clientSecret),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.callbackUrl,
        client_id: config.clientId,
        code_verifier: verifier,
      }),
    })
  } catch {
    throw new TelegramOidcError('provider_unavailable')
  }
  if (!response.ok) throw new TelegramOidcError('invalid_response')
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new TelegramOidcError('invalid_response')
  }
  const idToken = typeof body === 'object' && body !== null
    && 'id_token' in body && typeof body.id_token === 'string'
    ? body.id_token : null
  if (!idToken || idToken.length > 16_384) {
    throw new TelegramOidcError('invalid_response')
  }
  return idToken
}

export async function verifyTelegramIdToken(input: {
  idToken: string
  clientId: string
  expectedNonceHash: string
  flowCreatedAt: Date
  now: Date
  verificationKey?: CryptoKey
}): Promise<VerifiedTelegramIdentity> {
  try {
    const result = await jwtVerify(input.idToken, input.verificationKey ?? telegramJwks, {
      issuer: TELEGRAM_ISSUER,
      audience: input.clientId,
      algorithms: ['RS256'],
      clockTolerance: 5,
      currentDate: input.now,
    })
    const { payload } = result
    if (typeof payload.iat !== 'number'
      || payload.iat * 1000 < input.flowCreatedAt.getTime() - 60_000
      || payload.iat * 1000 > input.now.getTime() + 5_000
      || typeof payload.nonce !== 'string'
      || !timingSafeEqualText(await sha256Base64Url(payload.nonce), input.expectedNonceHash)
      || typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 255) {
      throw new TelegramOidcError('invalid_token')
    }
    const profileId = payload.id
    const telegramUserId = typeof profileId === 'number' && Number.isSafeInteger(profileId)
      ? String(profileId)
      : typeof profileId === 'string' && /^\d{1,32}$/.test(profileId) ? profileId : null
    if (!telegramUserId) throw new TelegramOidcError('invalid_token')
    const username = typeof payload.preferred_username === 'string'
      ? payload.preferred_username.trim().slice(0, 64) || null
      : null
    return { subject: payload.sub, telegramUserId, username }
  } catch (error) {
    if (error instanceof TelegramOidcError) throw error
    if (error instanceof joseErrors.JOSEError) throw new TelegramOidcError('invalid_token')
    throw new TelegramOidcError('provider_unavailable')
  }
}
