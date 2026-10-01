import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
} from 'jose'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearAccessKeyResolverCacheForTests,
  getAccessKeyResolver,
  resolveAccessIdentity,
  verifyAccessJwt,
  verifyRecentAccessAuthentication,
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
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'unauthenticated' })
  })
})

describe('complete Cloudflare Access identity resolution', () => {
  const identity = { email: 'finance@example.test', subject: 'subject-123', groups: [], issuedAt: 1 }
  const config = { CF_ACCESS_TEAM_DOMAIN: 'https://test-team.cloudflareaccess.com' }

  it('loads full Access groups when the signed application JWT omitted the role claim', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      user_uuid: 'subject-123', email: 'finance@example.test', service_token_status: false,
      groups: [{ id: 'opaque-group-id', name: 'finance' }, { id: 'another-id', name: 'support' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const request = new Request('https://admin.test/api/admin/me', { headers: { Cookie: 'CF_Authorization=header.payload.signature' } })
    await expect(resolveAccessIdentity(request, identity, config, { fetcher })).resolves.toMatchObject({
      subject: 'subject-123', groups: ['finance', 'support'],
    })
    expect(fetcher).toHaveBeenCalledWith(
      new URL('/cdn-cgi/access/get-identity', 'https://test-team.cloudflareaccess.com/'),
      expect.objectContaining({ headers: expect.objectContaining({ Cookie: 'CF_Authorization=header.payload.signature' }), redirect: 'manual' }),
    )
  })

  it('does not trust a full-identity response for a different user', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      user_uuid: 'different-subject', email: 'finance@example.test', groups: [{ name: 'finance' }],
    }), { status: 200 }))
    const request = new Request('https://admin.test/api/admin/me', { headers: { Cookie: 'CF_Authorization=header.payload.signature' } })
    await expect(resolveAccessIdentity(request, identity, config, { fetcher })).rejects.toThrow('Cloudflare Access identity is unavailable.')
  })

  it('uses already verified known role claims without an extra identity request', async () => {
    const fetcher = vi.fn()
    const request = new Request('https://admin.test/api/admin/me', { headers: { Cookie: 'CF_Authorization=header.payload.signature' } })
    await expect(resolveAccessIdentity(request, { ...identity, groups: ['finance'] }, config, { fetcher })).resolves.toMatchObject({ groups: ['finance'] })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('prefers ctx.access full identity when the Worker invocation provides it', async () => {
    const fetcher = vi.fn()
    const access = { getIdentity: vi.fn(async () => ({
      user_uuid: 'subject-123', email: 'finance@example.test', groups: [{ id: 'group-id', name: 'finance' }],
    })) }
    await expect(resolveAccessIdentity(new Request('https://admin.test/api/admin/me'), identity, config, {
      access, fetcher,
    })).resolves.toMatchObject({ groups: ['finance'] })
    expect(access.getIdentity).toHaveBeenCalledOnce()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('uses the verified assertion token when the forwarded Cookie header is unavailable', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      user_uuid: 'subject-123', email: 'finance@example.test', groups: [{ name: 'finance' }],
    }), { status: 200 }))
    await expect(resolveAccessIdentity(new Request('https://admin.test/api/admin/me'), identity, config, {
      assertionToken: 'header.payload.signature', fetcher,
    })).resolves.toMatchObject({ groups: ['finance'] })
    expect(fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
      headers: expect.objectContaining({ Cookie: 'CF_Authorization=header.payload.signature' }),
    }))
  })

  it('fails closed when the full identity endpoint is unavailable', async () => {
    const request = new Request('https://admin.test/api/admin/me', { headers: { Cookie: 'CF_Authorization=header.payload.signature' } })
    await expect(resolveAccessIdentity(request, identity, config, {
      fetcher: async () => { throw new TypeError('network detail must not escape') },
    })).rejects.toMatchObject({ category: 'identity_endpoint_fetch_error', endpointStatus: null })
  })

  it('keeps an authenticated identity unprivileged when full identity has no groups', async () => {
    const request = new Request('https://admin.test/api/admin/me', { headers: { Cookie: 'CF_Authorization=header.payload.signature' } })
    await expect(resolveAccessIdentity(request, identity, config, {
      fetcher: async () => new Response(JSON.stringify({ user_uuid: 'subject-123', email: 'finance@example.test' }), { status: 200 }),
    })).resolves.toMatchObject({ groups: [] })
  })

  it('fails closed for a malformed full identity response', async () => {
    const request = new Request('https://admin.test/api/admin/me', { headers: { Cookie: 'CF_Authorization=header.payload.signature' } })
    await expect(resolveAccessIdentity(request, identity, config, {
      fetcher: async () => new Response('{not-json', { status: 200 }),
    })).rejects.toMatchObject({ category: 'identity_response_malformed', endpointStatus: 200 })
  })
})

describe('recent Cloudflare Access authentication', () => {
  const identity = {
    email: 'verified-admin@example.test',
    subject: 'stable-access-subject',
    groups: ['finance'],
    issuedAt: 1,
  }
  const request = new Request('https://admin.example.test/action', {
    headers: { Cookie: 'CF_Authorization=aaa.bbb.ccc' },
  })
  const response = (value: unknown) => async () => new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

  it('accepts a fresh login timestamp bound to the verified Access subject', async () => {
    await expect(verifyRecentAccessAuthentication(request, identity, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
    }, {
      nowEpochSeconds: 10_000,
      fetcher: response({
        user_uuid: identity.subject,
        email: identity.email,
        iat: 9_800,
        service_token_status: false,
      }),
    })).resolves.toEqual({ authenticatedAt: 9_800 })
  })

  it('rejects stale login even when the application JWT was issued recently', async () => {
    await expect(verifyRecentAccessAuthentication(request, {
      ...identity,
      issuedAt: 9_999,
    }, { CF_ACCESS_TEAM_DOMAIN: issuer }, {
      nowEpochSeconds: 10_000,
      fetcher: response({
        user_uuid: identity.subject,
        email: identity.email,
        iat: 9_699,
        service_token_status: false,
      }),
    })).rejects.toThrow('Recent Access authentication is required.')
  })

  it.each([
    [{ user_uuid: 'another-subject', email: identity.email, iat: 9_900 }, 'subject mismatch'],
    [{ user_uuid: identity.subject, email: identity.email, iat: 9_900, service_token_status: true }, 'service token'],
    [{ user_uuid: identity.subject, email: identity.email }, 'missing login time'],
  ])('fails closed for %s (%s)', async (body, _label) => {
    await expect(verifyRecentAccessAuthentication(request, identity, {
      CF_ACCESS_TEAM_DOMAIN: issuer,
    }, { nowEpochSeconds: 10_000, fetcher: response(body) })).rejects.toThrow()
  })

  it('rejects a missing Access authorization cookie without calling identity service', async () => {
    let called = false
    await expect(verifyRecentAccessAuthentication(
      new Request('https://admin.example.test/action'),
      identity,
      { CF_ACCESS_TEAM_DOMAIN: issuer },
      { fetcher: async () => { called = true; return new Response('{}') } },
    )).rejects.toThrow()
    expect(called).toBe(false)
  })
})
