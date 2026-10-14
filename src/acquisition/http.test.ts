import { describe, expect, it, vi } from 'vitest'
import { captureWebAcquisitionHttp, captureWebAcquisitionRequest, bindWebAcquisitionFromRequest } from './http'
import type { AcquisitionStore } from './service'

function store(overrides: Partial<AcquisitionStore> = {}): AcquisitionStore {
  return {
    captureWeb: vi.fn().mockResolvedValue({ resultCode: 'captured', visitorId: '1' }),
    bindWeb: vi.fn().mockResolvedValue('bound'),
    captureTelegram: vi.fn(), linkPendingTelegram: vi.fn(), bindPendingTelegram: vi.fn(),
    bindPendingTelegramByIdentity: vi.fn(), recordShoppingOffer: vi.fn(), ...overrides,
  }
}
const rawToken = 'A'.repeat(43)
const hashedToken = 'H'.repeat(43)

describe('server-side Web acquisition capture', () => {
  it('collects nothing and creates no cookie while the gate is disabled', async () => {
    const db = store()
    const result = await captureWebAcquisitionRequest(new Request('https://cashly.example/?utm_source=tiktok'), null,
      { ACQUISITION_TRACKING_ENABLED: 'false' }, { store: db })
    expect(result).toEqual({ setCookie: null, captured: false })
    expect(db.captureWeb).not.toHaveBeenCalled()
  })

  it('sets a secure opaque cookie and sends only its hash to storage', async () => {
    const db = store()
    const result = await captureWebAcquisitionRequest(new Request('https://cashly.example/?utm_source=tiktok&utm_medium=social'), null,
      { ACQUISITION_TRACKING_ENABLED: 'true' }, {
        store: db, randomToken: () => rawToken, hashToken: vi.fn().mockResolvedValue(hashedToken),
      })
    expect(result.setCookie).toContain('__Host-cashly_acq=')
    expect(result.setCookie).toContain('Secure; HttpOnly; SameSite=Lax')
    expect(db.captureWeb).toHaveBeenCalledWith(hashedToken, null, expect.objectContaining({ source: 'tiktok' }))
    expect(JSON.stringify(vi.mocked(db.captureWeb).mock.calls)).not.toContain(rawToken)
  })

  it('rotates rather than rebinding a shared-device visitor owned by another customer', async () => {
    const db = store({ captureWeb: vi.fn()
      .mockResolvedValueOnce({ resultCode: 'rotate_required', visitorId: '1' })
      .mockResolvedValueOnce({ resultCode: 'captured', visitorId: '2' }) })
    const tokens = [rawToken, 'B'.repeat(43)]
    const result = await captureWebAcquisitionRequest(new Request('https://cashly.example/app', {
      headers: { cookie: `__Host-cashly_acq=${rawToken}` },
    }), 42, { ACQUISITION_TRACKING_ENABLED: 'true' }, {
      store: db, randomToken: () => tokens.pop()!, hashToken: async token => `hash-${token}`,
    })
    expect(db.captureWeb).toHaveBeenCalledTimes(2)
    expect(result.setCookie).toContain('B'.repeat(43))
  })

  it('binds only the server-provided customer and clears a conflicting cookie', async () => {
    const db = store({ bindWeb: vi.fn().mockResolvedValue('rotate_required') })
    const request = new Request('https://cashly.example/auth/callback?user_id=999', {
      headers: { cookie: `__Host-cashly_acq=${rawToken}` },
    })
    const cookie = await bindWebAcquisitionFromRequest(request, 7,
      { ACQUISITION_TRACKING_ENABLED: 'true' }, { store: db, hashToken: async () => hashedToken })
    expect(db.bindWeb).toHaveBeenCalledWith(hashedToken, 7)
    expect(cookie).toContain('Max-Age=0')
  })

  it('uses strict same-origin bounded JSON and ignores browser-supplied customer identity', async () => {
    const db = store()
    const request = new Request('https://cashly.example/api/acquisition/capture', {
      method: 'POST', headers: { origin: 'https://cashly.example', 'content-type': 'application/json' },
      body: JSON.stringify({ landingPath:'/cashback', source:'tiktok', medium:'social', user_id:999,
        referrer:'https://ref.example/private?secret=1' }),
    })
    const response = await captureWebAcquisitionHttp(request, 7, {
      CASHLY_WEB_ORIGIN:'https://cashly.example', ACQUISITION_TRACKING_ENABLED:'true',
    }, { store:db, randomToken:()=>rawToken, hashToken:async()=>hashedToken })
    expect(response.status).toBe(204)
    expect(db.captureWeb).toHaveBeenCalledWith(hashedToken, 7, expect.objectContaining({
      landingPath:'/cashback', referrerHostname:'ref.example',
    }))
    expect(JSON.stringify(vi.mocked(db.captureWeb).mock.calls)).not.toContain('999')
    const crossOrigin = await captureWebAcquisitionHttp(new Request(request.url, {
      method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}',
    }),null,{CASHLY_WEB_ORIGIN:'https://cashly.example',ACQUISITION_TRACKING_ENABLED:'true'},{store:db})
    expect(crossOrigin.status).toBe(403)
  })
})
