import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminPost } from './api'

describe('Admin API safe Featured Promotion errors', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows the server-safe Featured Promo message instead of the generic Admin API error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, error: {
      code: 'featured_promo_provider_rejected',
      message: 'AliExpress Featured Promotions request failed: provider code 12345 — Permission denied',
    } }, { status: 502 })))
    await expect(adminPost('/api/admin/actions/home-promotions/featured-promo/discover', {}, 'csrf'))
      .rejects.toMatchObject({
        message: 'AliExpress Featured Promotions request failed: provider code 12345 — Permission denied',
        code: 'featured_promo_provider_rejected',
      })
  })

  it('does not surface arbitrary backend messages for unrelated API errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'database_error', message: 'sensitive detail' }, { status: 500 })))
    await expect(adminPost('/api/admin/other-action', {}, 'csrf')).rejects.toMatchObject({
      message: 'The admin API returned an unexpected error.',
    })
  })
})
