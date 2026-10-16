import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import worker, { hasNamedCookie } from './index'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {}, WorkerEntrypoint: class {} }))

type WorkerEnv = Parameters<typeof worker.fetch>[1]

function assetEnvironment() {
  const fetch = vi.fn(async () => new Response('<main>Cashly homepage</main>', {
    status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
  }))
  return { env: { ASSETS: { fetch } } as WorkerEnv, fetch }
}

describe('session-hinted public root routing', () => {
  it('serves the static homepage without a session cookie or database binding', async () => {
    const { env, fetch } = assetEnvironment()
    const response = await worker.fetch(new Request('https://cash-ly.com/'), env)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('Cashly homepage')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('redirects cookie presence to the app without treating it as authentication', async () => {
    const { env, fetch } = assetEnvironment()
    const response = await worker.fetch(new Request('https://cash-ly.com/', {
      headers: { cookie: '__Host-cashly_session=stale-or-invalid' },
    }), env)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/app/')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not expose or log a session-cookie value', async () => {
    const value = 'sensitive-session-cookie'
    const information = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { env } = assetEnvironment()
    const response = await worker.fetch(new Request('https://cash-ly.com/', {
      headers: { cookie: `__Host-cashly_session=${value}` },
    }), env)
    expect(`${response.headers.get('location') ?? ''}${await response.text()}`).not.toContain(value)
    expect(JSON.stringify([...information.mock.calls, ...warning.mock.calls, ...failure.mock.calls])).not.toContain(value)
    vi.restoreAllMocks()
  })

  it('checks only the exact cookie name and keeps non-root public pages static-first', () => {
    expect(hasNamedCookie(new Request('https://cash-ly.com/', { headers: { cookie: 'other=1' } }), '__Host-cashly_session')).toBe(false)
    expect(hasNamedCookie(new Request('https://cash-ly.com/', { headers: { cookie: '__Host-cashly_session=' } }), '__Host-cashly_session')).toBe(false)
    const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')) as { assets: { run_worker_first: string[] } }
    expect(config.assets.run_worker_first).toEqual(['/', '/health', '/auth/*', '/api/*', '/media/promotions/*', '/telegram/*'])
    expect(config.assets.run_worker_first).not.toContain('/*')
  })
})
