import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('notification acknowledgement read safety', () => {
  const detail = readFileSync(fileURLToPath(new URL('./notification-read-service.ts', import.meta.url)), 'utf8')
  const list = readFileSync(fileURLToPath(new URL('./notification-operations-service.ts', import.meta.url)), 'utf8')

  it('uses safe acknowledgement and action-audit views only', () => {
    expect(detail).toContain('notification_acknowledgements_safe')
    expect(detail).toContain('notification_action_audit_safe')
    expect(list).toContain('notification_acknowledgements_safe')
    expect(detail).not.toContain('admin_actions_api.notification_acknowledgements\n')
  })

  it('does not expose payloads, destinations, raw errors, or credentials', () => {
    const combined = detail + list
    expect(combined).not.toMatch(/\bpayload\b|telegram_user_id|chat_id|destination|wallet|phone|authorization|database_url/i)
    expect(combined).not.toContain('lastError:')
  })

  it('keeps acknowledgement list operations SELECT-only', () => {
    expect(list).not.toMatch(/\b(insert|update|delete|truncate|alter|drop)\b/i)
  })
})
