import { describe, expect, it } from 'vitest'
import { parseJsonObject, readBoundedBody } from './bounded-body'

describe('bounded request-body reader', () => {
  it('rejects a declared oversized body immediately', async () => {
    const request = new Request('https://cashly.example/write', {
      method: 'POST', headers: { 'content-length': '513' }, body: '{}',
    })
    expect(await readBoundedBody(request, 512)).toEqual({ ok: false, error: 'payload_too_large' })
  })

  it('bounds streamed bodies when Content-Length is absent', async () => {
    const request = new Request('https://cashly.example/write', {
      method: 'POST', body: new Uint8Array(513),
    })
    expect(request.headers.has('content-length')).toBe(false)
    expect(await readBoundedBody(request, 512)).toEqual({ ok: false, error: 'payload_too_large' })
  })

  it('accepts the exact byte boundary and parses only afterward', async () => {
    const prefix = '{"value":"'
    const suffix = '"}'
    const body = `${prefix}${'a'.repeat(512 - prefix.length - suffix.length)}${suffix}`
    const bounded = await readBoundedBody(new Request('https://cashly.example/write', {
      method: 'POST', body,
    }), 512)
    expect(bounded.ok).toBe(true)
    if (bounded.ok) expect(parseJsonObject(bounded.bytes)).toEqual({ value: 'a'.repeat(500) })
  })

  it('returns null for malformed JSON below the cap', async () => {
    const bounded = await readBoundedBody(new Request('https://cashly.example/write', {
      method: 'POST', body: '{broken',
    }), 512)
    expect(bounded.ok).toBe(true)
    if (bounded.ok) expect(parseJsonObject(bounded.bytes)).toBeNull()
  })
})
