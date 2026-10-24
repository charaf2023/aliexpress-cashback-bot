import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./src/config', () => ({ publicSiteConfig: { turnstileSiteKey: 'public-test-sitekey' } }))
import { challengeAnonymousAction } from './src/turnstile'

afterEach(() => vi.unstubAllGlobals())

describe('lazy anonymous Turnstile widget', () => {
  it('gets distinct action-bound tokens and removes each used widget', async () => {
    let options: Record<string, unknown> = {}
    const api = {
      render: vi.fn((_container: HTMLElement, config: Record<string, unknown>) => { options = config; return 'widget-id' }),
      execute: vi.fn(() => (options.callback as (token: string) => void)('fresh-token')),
      reset: vi.fn(), remove: vi.fn(),
    }
    vi.stubGlobal('window', { turnstile: api })
    const container = { getBoundingClientRect: () => ({ width: 280 }), replaceChildren: vi.fn() } as unknown as HTMLElement
    const first = await challengeAnonymousAction(container, 'public_shop')
    expect(first.token).toBe('fresh-token')
    expect(api.reset).not.toHaveBeenCalled()
    first.finish()
    expect(options).toMatchObject({ sitekey: 'public-test-sitekey', action: 'public_shop',
      execution: 'execute', appearance: 'interaction-only', size: 'compact' })
    const second = await challengeAnonymousAction(container, 'pending_order')
    expect(second.token).toBe('fresh-token')
    second.finish()
    expect(options.action).toBe('pending_order')
    expect(api.render).toHaveBeenCalledTimes(2)
    expect(api.reset).toHaveBeenCalledTimes(2)
    expect(api.remove).toHaveBeenCalledTimes(2)
  })

  it('discards a failed challenge so retry can get a new widget', async () => {
    let options: Record<string, unknown> = {}
    const api = { render: vi.fn((_container: HTMLElement, config: Record<string, unknown>) => { options = config; return 'widget-id' }),
      execute: vi.fn(() => (options['error-callback'] as () => void)()), reset: vi.fn(), remove: vi.fn() }
    vi.stubGlobal('window', { turnstile: api })
    const container = { getBoundingClientRect: () => ({ width: 390 }), replaceChildren: vi.fn() } as unknown as HTMLElement
    await expect(challengeAnonymousAction(container, 'public_shop')).rejects.toThrow('turnstile_failed')
    expect(api.reset).toHaveBeenCalledOnce()
    expect(api.remove).toHaveBeenCalledOnce()
  })
})
