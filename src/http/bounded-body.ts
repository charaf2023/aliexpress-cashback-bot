export type BoundedBodyResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: 'payload_too_large' }

export function declaredLengthExceeds(request: Request, maximumBytes: number): boolean {
  const value = request.headers.get('content-length')
  if (value === null || !/^\d+$/.test(value)) return false
  try {
    return BigInt(value) > BigInt(maximumBytes)
  } catch {
    return false
  }
}

/** Reads at most maximumBytes from either fixed-length or streaming requests. */
export async function readBoundedBody(
  request: Request,
  maximumBytes: number,
): Promise<BoundedBodyResult> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) {
    throw new TypeError('A non-negative safe byte limit is required.')
  }
  if (declaredLengthExceeds(request, maximumBytes)) {
    return { ok: false, error: 'payload_too_large' }
  }
  if (request.body === null) return { ok: true, bytes: new Uint8Array() }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > maximumBytes) {
        await reader.cancel().catch(() => undefined)
        return { ok: false, error: 'payload_too_large' }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, bytes }
}

export function parseJsonObject(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes))
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

export function payloadTooLargeResponse(): Response {
  return Response.json({ error: 'payload_too_large' }, {
    status: 413,
    headers: {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  })
}
