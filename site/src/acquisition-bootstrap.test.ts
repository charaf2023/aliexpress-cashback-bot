import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureAcquisitionEntry } from './acquisition-bootstrap'

describe('acquisition bootstrap', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('makes one bounded same-origin call with only approved acquisition fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('location', { pathname: '/cashback', search: '?utm_source=tiktok&utm_medium=paid_social&utm_campaign=ramadan_2027&private=drop-me' })
    vi.stubGlobal('document', { referrer: 'https://example.com/private?secret=yes' })
    vi.stubGlobal('fetch', fetchMock)
    await captureAcquisitionEntry()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/acquisition/capture')
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', keepalive: true })
    expect(JSON.parse(init.body)).toEqual({
      landingPath: '/cashback', referrer: 'https://example.com',
      source: 'tiktok', medium: 'paid_social', campaign: 'ramadan_2027',
    })
    expect(init.body).not.toContain('drop-me')
    expect(init.body).not.toContain('secret=yes')
  })

  it('never interrupts the customer page when capture is unavailable', async () => {
    vi.stubGlobal('location', { pathname: '/app/', search: '' })
    vi.stubGlobal('document', { referrer: '' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(captureAcquisitionEntry()).resolves.toBeUndefined()
  })

  it('preserves document-navigation attribution on internal customer navigation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('location', { pathname: '/app/orders', search: '?utm_source=google' })
    vi.stubGlobal('document', { referrer: 'https://external.example/old-entry' })
    vi.stubGlobal('fetch', fetchMock)
    await captureAcquisitionEntry('https://cash-ly.com/app/balance')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      landingPath: '/app/orders', referrer: 'https://cash-ly.com', source: 'google',
    })
  })

  it('does not duplicate the Worker capture for the root document', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('location', { pathname: '/', search: '?utm_source=tiktok' })
    vi.stubGlobal('document', { referrer: '' })
    vi.stubGlobal('fetch', fetchMock)
    await captureAcquisitionEntry()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
