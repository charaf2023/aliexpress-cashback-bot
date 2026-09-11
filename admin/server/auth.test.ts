import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from 'jose'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearAccessKeyResolverCacheForTests,
  getAccessKeyResolver,
  verifyAccessJwt,
} from './auth'
import { createAdminApp } from '../worker'

const issuer = 'https://test-team.cloudflareaccess.com'
const audience = 'test-application-audience'

async function keyFixture() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  jwk.kid = 'test-key'
  return {
    privateKey,
    resolver: createLocalJWKSet({ keys: [jwk] }),
  }
}

async function token(
  privateKey: CryptoKey,
  overrides: { aud?: string; iss?: string; expiresAt?: number } = {},
) {
  return new SignJWT({ email: 'verified-admin@example.test' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(overrides.iss ?? issuer)
    .setAudience(overrides.aud ?? audience)
    .setSubject('test-admin')
    .setIssuedAt()
    .setExpirationTime(overrides.expiresAt ?? Math.floor(Date.now() / 1000) + 300)
    .sign(privateKey)
}

describe('Cloudflare Access JWT verification', () => {
  beforeEach(() => clearAccessKeyResolverCacheForTests())

  it('reuses the JWKS resolver for the configured Access issuer', async () => {
    const fixture = await keyFixture()
    let calls = 0
    const factory = () => {
      calls += 1
      return fixture.resolver
    }
    expect(getAccessKeyResolver(issuer, factory)).toBe(fixture.resolver)
    expect(getAccessKeyResolver(issuer, factory)).toBe(fixture.resolver)
    expect(calls).toBe(1)
  })

  it('accepts a valid signed token and returns only verified identity fields', async () => {
    const fixture = await keyFixture()
    const signed = await token(fixture.privateKey)
    await expect(verifyAccessJwt(signed, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
      CF_ACCESS_AUD: audience,
    }, fixture.resolver)).resolves.toEqual({
      email: 'verified-admin@example.test',
      subject: 'test-admin',
      groups: [],
      issuedAt: expect.any(Number),
    })
  })

  it('rejects an invalid signature', async () => {
    const trusted = await keyFixture()
    const untrusted = await keyFixture()
    const signed = await token(untrusted.privateKey)
    await expect(verifyAccessJwt(signed, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
      CF_ACCESS_AUD: audience,
    }, trusted.resolver)).rejects.toThrow()
  })

  it('rejects a wrong audience', async () => {
    const fixture = await keyFixture()
    const signed = await token(fixture.privateKey, { aud: 'wrong-audience' })
    await expect(verifyAccessJwt(signed, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
      CF_ACCESS_AUD: audience,
    }, fixture.resolver)).rejects.toThrow()
  })

  it('rejects a wrong issuer', async () => {
    const fixture = await keyFixture()
    const signed = await token(fixture.privateKey, {
      iss: 'https://other-team.cloudflareaccess.com',
    })
    await expect(verifyAccessJwt(signed, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
      CF_ACCESS_AUD: audience,
    }, fixture.resolver)).rejects.toThrow()
  })

  it('rejects an expired token', async () => {
    const fixture = await keyFixture()
    const signed = await token(fixture.privateKey, {
      expiresAt: Math.floor(Date.now() / 1000) - 60,
    })
    await expect(verifyAccessJwt(signed, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
      CF_ACCESS_AUD: audience,
    }, fixture.resolver)).rejects.toThrow()
  })

  it('fails closed when the Access assertion is missing', async () => {
    const app = createAdminApp(async () => ({ email: null, subject: null, groups: [], issuedAt: null }))
    const response = await app.request('https://admin.example.test/api/admin/settings', {}, {
      ASSETS: { fetch: async () => new Response() } as unknown as Fetcher,
      DATABASE_URL: 'unused',
      CF_ACCESS_TEAM_DOMAIN: issuer,
      CF_ACCESS_AUD: audience,
    })
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'forbidden' })
  })
})
