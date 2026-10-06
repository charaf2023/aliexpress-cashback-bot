import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AliExpressClientError,
  callAliExpressDirect,
  signAliExpressRequest,
} from './client'

const env = {
  ALIEXPRESS_APP_KEY: 'test-app-key',
  ALIEXPRESS_APP_SECRET: 'test-app-secret',
  ALIEXPRESS_API_TIMEOUT_MS: '1000',
  ALIEXPRESS_API_READ_RETRIES: '2',
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('AliExpress provider client safeguards', () => {
  it('signs a canonical parameter order without exposing the secret', () => {
    const first = signAliExpressRequest({ z: '2', a: '1' }, 'secret')
    const second = signAliExpressRequest({ a: '1', z: '2' }, 'secret')
    expect(first).toBe(second)
    expect(first).toMatch(/^[A-F0-9]{64}$/)
    expect(first).not.toContain('secret')
  })

  it('retries a rate-limited read and returns the successful response', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const pending = callAliExpressDirect<{ ok: boolean }>('read.method', {}, env, { retryTransientRead: true })
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toMatchObject({ httpStatus: 200, data: { ok: true } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('fails closed with a normalized timeout error', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })))
    const pending = callAliExpressDirect('read.method', {}, { ...env, ALIEXPRESS_API_READ_RETRIES: '0' }, { retryTransientRead: true })
    const assertion = expect(pending).rejects.toMatchObject({ kind: 'timeout' } satisfies Partial<AliExpressClientError>)
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
  })

  it('does not retry calls unless the caller explicitly marks them read-only', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(callAliExpressDirect('write.method', {}, env)).rejects.toMatchObject({ kind: 'transient_http' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('normalizes malformed provider responses without including their body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('provider-secret-payload', { status: 200 })))
    await expect(callAliExpressDirect('read.method', {}, env)).rejects.toMatchObject({
      kind: 'invalid_response',
      message: 'AliExpress API returned an invalid response.',
    })
  })
})
