import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import worker from './index'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {}, WorkerEntrypoint: class {} }))

type WorkerEnv = Parameters<typeof worker.fetch>[1]

const identityRoutes = [
  '/auth/identity/decision',
  '/auth/identity/telegram-decision',
  '/auth/identity/conflict',
  '/auth/onboarding/country',
] as const

const canonicalIdentityRoutes = identityRoutes.map((route) => `${route}/`)

function createAssetEnv() {
  const fetch = vi.fn(async (request: Request) => new Response(
    `<main data-path="${new URL(request.url).pathname}">Cashly identity page</main>`,
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
  ))
  const env = { ASSETS: { fetch } } as WorkerEnv
  return { env, fetch }
}

describe('customer identity asset routes', () => {
  it('declares the ASSETS runtime binding in the authoritative Main Worker config', () => {
    const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')) as {
      assets?: { binding?: string }
    }
    expect(config.assets?.binding).toBe('ASSETS')
  })

  it.each(identityRoutes)('%s renders through the injected ASSETS binding', async (route) => {
    const { env, fetch } = createAssetEnv()
    const response = await worker.fetch(new Request(`https://cash-ly.com${route}`), env)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).toContain(`data-path="${route}"`)
    expect(fetch).toHaveBeenCalledOnce()
    const forwarded = fetch.mock.calls[0]?.[0]
    expect(forwarded).toBeInstanceOf(Request)
    expect(new URL(forwarded.url).pathname).toBe(route)
  })

  it.each(canonicalIdentityRoutes)('%s renders after static-assets canonicalization', async (route) => {
    const { env, fetch } = createAssetEnv()
    const response = await worker.fetch(new Request(`https://cash-ly.com${route}`), env)

    expect(response.status).toBe(200)
    expect(fetch).toHaveBeenCalledOnce()
    const forwarded = fetch.mock.calls[0]?.[0]
    expect(new URL(forwarded.url).pathname).toBe(route)
  })

  it.each(['ar', 'en', 'fr'] as const)('serves the conflict shell with optional %s locale context', async (locale) => {
    const { env, fetch } = createAssetEnv()
    const response = await worker.fetch(
      new Request(`https://cash-ly.com/auth/identity/conflict?locale=${locale}`),
      env,
    )

    expect(response.status).toBe(200)
    expect(fetch).toHaveBeenCalledOnce()
    const forwarded = fetch.mock.calls[0]?.[0]
    expect(new URL(forwarded.url).searchParams.get('locale')).toBe(locale)
  })

  it('serves direct conflict navigation without pending state, database access, or sensitive output', async () => {
    const { env } = createAssetEnv()
    const response = await worker.fetch(
      new Request('https://cash-ly.com/auth/identity/conflict'),
      env,
    )
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(body).not.toMatch(/provider_subject|id_token|access_token|authorization|cookie/i)
  })
})
