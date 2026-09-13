import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('notification operations read service', () => {
  const source = readFileSync(fileURLToPath(new URL('./notification-operations-service.ts', import.meta.url)), 'utf8')

  it('defines exact state and recent-delivery metrics', () => {
    expect(source).toContain("n.status = 'pending'")
    expect(source).toContain("n.status = 'sending'")
    expect(source).toContain("n.status = 'sent'")
    expect(source).toContain("n.status = 'failed'")
    expect(source).toContain("n.attempt_count = 8")
    expect(source).toContain("outcome = 'completed'")
    expect(source).toContain("n.sent_at >= now() - interval '24 hours'")
  })

  it('uses the worker stale-lock threshold and safe failure classification', () => {
    expect(source).toContain("n.locked_at < now() - interval '10 minutes'")
    expect(source).toContain('safeNotificationFailureCategory')
    expect(source).not.toMatch(/telegram_user_id|chat_id|destination|wallet|phone/i)
  })

  it('contains SELECT-only database access and excludes payloads', () => {
    expect(source).not.toMatch(/\b(insert|update|delete|truncate|alter|drop)\b/i)
    expect(source).not.toMatch(/\bpayload\b/i)
  })
})
