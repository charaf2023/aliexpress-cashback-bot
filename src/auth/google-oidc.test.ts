import { generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'
import { sha256Base64Url } from './crypto'
import { buildGoogleAuthorizationUrl, GoogleOidcError, verifyGoogleIdToken } from './google-oidc'

const now = new Date('2026-10-06T12:00:00Z')
const nonce = 'n'.repeat(43)
const clientId = 'cashly-web.apps.googleusercontent.com'

async function signedToken(overrides: { issuer?: string; audience?: string; expiresAt?: number;
  nonce?: string; key?: CryptoKey; issuedAt?: number } = {}) {
  const pair = overrides.key ? null : await generateKeyPair('RS256')
  const token = await new SignJWT({ nonce: overrides.nonce ?? nonce,
    email: 'customer@example.test', email_verified: true, name: 'Mutable Name' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(overrides.issuer ?? 'https://accounts.google.com')
    .setAudience(overrides.audience ?? clientId).setSubject('stable-google-subject')
    .setIssuedAt(overrides.issuedAt ?? Math.floor(now.getTime()/1000))
    .setExpirationTime(overrides.expiresAt ?? Math.floor(now.getTime()/1000)+3600)
    .sign(overrides.key ?? pair!.privateKey)
  return { token, publicKey: pair?.publicKey }
}

describe('Google OIDC', () => {
  it('uses authorization code, minimal identity scopes, nonce and PKCE S256', () => {
    const url = new URL(buildGoogleAuthorizationUrl({ config: { webOrigin: 'https://cashly.example',
      callbackUrl: 'https://cashly.example/auth/google/callback', clientId,
      clientSecret: 'development-secret-value' }, state: 's'.repeat(43), nonce,
      codeChallenge: 'c'.repeat(43) }))
    expect(url.origin).toBe('https://accounts.google.com')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('openid email profile')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('nonce')).toBe(nonce)
  })

  it('verifies signed issuer, audience, time and nonce while treating sub as authority', async () => {
    const { token, publicKey } = await signedToken()
    await expect(verifyGoogleIdToken({ idToken: token, clientId,
      expectedNonceHash: await sha256Base64Url(nonce), flowCreatedAt: new Date(now.getTime()-1000),
      now, verificationKey: publicKey })).resolves.toEqual({ subject: 'stable-google-subject',
      email: 'customer@example.test', emailVerified: true })
  })

  for (const scenario of [
    ['wrong issuer',{ issuer:'https://attacker.invalid' }], ['wrong audience',{ audience:'other.apps.googleusercontent.com' }],
    ['expired',{ expiresAt:Math.floor(now.getTime()/1000)-10 }], ['nonce mismatch',{ nonce:'wrong' }],
    ['old issued-at',{ issuedAt:Math.floor(now.getTime()/1000)-120 }],
  ] as const) it(`rejects ${scenario[0]}`, async () => {
    const { token, publicKey } = await signedToken(scenario[1])
    await expect(verifyGoogleIdToken({ idToken: token, clientId,
      expectedNonceHash: await sha256Base64Url(nonce), flowCreatedAt:new Date(now.getTime()-1000),
      now, verificationKey:publicKey })).rejects.toMatchObject({ category:'invalid_token' } satisfies Partial<GoogleOidcError>)
  })

  it('rejects an invalid signature', async () => {
    const signer=await generateKeyPair('RS256'); const verifier=await generateKeyPair('RS256')
    const { token }=await signedToken({ key:signer.privateKey })
    await expect(verifyGoogleIdToken({ idToken:token,clientId,
      expectedNonceHash:await sha256Base64Url(nonce),flowCreatedAt:new Date(now.getTime()-1000),
      now,verificationKey:verifier.publicKey })).rejects.toMatchObject({ category:'invalid_token' })
  })
})
