import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

function source(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')
}

describe('admin source safety', () => {
  it('contains no replacement characters or common UTF-8 mojibake bytes', () => {
    const combined = [
      source('./app/AdminApp.tsx'),
      source('./app/presentation.ts'),
      source('./server/read-service.ts'),
      source('./worker.ts'),
    ].join('\n')
    for (const forbidden of ['\u{FFFD}', '\u{00E2}', '\u{00C2}', '\u{00F0}']) {
      expect(combined).not.toContain(forbidden)
    }
  })

  it('keeps the admin database service SELECT-only', () => {
    const readService = source('./server/read-service.ts')
    expect(readService).not.toMatch(/\b(insert|update|delete|upsert|truncate|alter|drop)\b/i)
    expect(readService).not.toContain('.insert(')
    expect(readService).not.toContain('.update(')
    expect(readService).not.toContain('.delete(')
  })

  it('contains no embedded credential-shaped values', () => {
    const combined = [
      source('./app/AdminApp.tsx'),
      source('./app/api.ts'),
      source('./server/auth.ts'),
      source('./server/read-service.ts'),
      source('./worker.ts'),
    ].join('\n')
    expect(combined).not.toMatch(/postgres(?:ql)?:\/\/[^\s'"<>]+/i)
    expect(combined).not.toMatch(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/)
  })
})
