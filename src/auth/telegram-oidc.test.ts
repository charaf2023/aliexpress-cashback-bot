import { generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'
import { sha256Base64Url } from './crypto'
import {
  buildTelegramAuthorizationUrl,
  TelegramOidcError,
  verifyTelegramIdToken,
} from './telegram-oidc'

const now = new Date('2026-10-03T20:00:00Z')
const nonce = 'n'.repeat(43)

async function signedToken(overrides: {
  issuer?: string
  audience?: string
  expiresAt?: number
  nonce?: string
  key?: CryptoKey
  issuedAt?: number
} = {}) {
  const pair = overrides.key ? null : await generateKeyPair('RS256')
  const privateKey = overrides.key ?? pair!.privateKey
  const token = await new SignJWT({ id: 123456789, preferred_username: 'cashly_user', nonce: overrides.nonce ?? nonce })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(overrides.issuer ?? 'https://oauth.telegram.org')
    .setAudience(overrides.audience ?? '123456789')
    .setSubject('telegram-oidc-subject')
    .setIssuedAt(overrides.issuedAt ?? Math.floor(now.getTime() / 1000))
    .setExpirationTime(overrides.expiresAt ?? Math.floor(now.getTime() / 1000) + 3600)
    .sign(privateKey)
  return { token, publicKey: pair?.publicKey }
}

describe('Telegram OIDC', () => {
  it('builds authorization-code PKCE parameters without phone scope', () => {
    const url = new URL(buildTelegramAuthorizationUrl({
      config: {
        webOrigin: 'https://cashly.example',
        callbackUrl: 'https://cashly.example/auth/telegram/callback',
        clientId: '123456789',
        clientSecret: 'test-client-secret-value',
      },
      state: 's'.repeat(43),
      nonce,
      codeChallenge: 'c'.repeat(43),
    }))
    expect(url.origin).toBe('https://oauth.telegram.org')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('openid profile')
    expect(url.searchParams.has('phone')).toBe(false)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  })

  it('verifies signature, issuer, audience, expiry, issued-at, nonce and signed Telegram ID', async () => {
    const { token, publicKey } = await signedToken()
    await expect(verifyTelegramIdToken({
      idToken: token,
      clientId: '123456789',
      expectedNonceHash: await sha256Base64Url(nonce),
      flowCreatedAt: new Date(now.getTime() - 1000),
      now,
      verificationKey: publicKey,
    })).resolves.toEqual({
      subject: 'telegram-oidc-subject',
      telegramUserId: '123456789',
      username: 'cashly_user',
    })
  })

  for (const scenario of [
    { name: 'wrong issuer', values: { issuer: 'https://attacker.invalid' } },
    { name: 'wrong audience', values: { audience: '987654321' } },
    { name: 'expired token', values: { expiresAt: Math.floor(now.getTime() / 1000) - 10 } },
    { name: 'wrong nonce', values: { nonce: 'wrong-nonce' } },
    { name: 'token issued before the login flow', values: { issuedAt: Math.floor(now.getTime() / 1000) - 120 } },
  ]) {
    it(`rejects ${scenario.name}`, async () => {
      const { token, publicKey } = await signedToken(scenario.values)
      await expect(verifyTelegramIdToken({
        idToken: token,
        clientId: '123456789',
        expectedNonceHash: await sha256Base64Url(nonce),
        flowCreatedAt: new Date(now.getTime() - 1000),
        now,
        verificationKey: publicKey,
      })).rejects.toMatchObject({ category: 'invalid_token' } satisfies Partial<TelegramOidcError>)
    })
  }

  it('rejects an invalid signature', async () => {
    const signer = await generateKeyPair('RS256')
    const verifier = await generateKeyPair('RS256')
    const { token } = await signedToken({ key: signer.privateKey })
    await expect(verifyTelegramIdToken({
      idToken: token,
      clientId: '123456789',
      expectedNonceHash: await sha256Base64Url(nonce),
      flowCreatedAt: new Date(now.getTime() - 1000),
      now,
      verificationKey: verifier.publicKey,
    })).rejects.toMatchObject({ category: 'invalid_token' } satisfies Partial<TelegramOidcError>)
  })
})
