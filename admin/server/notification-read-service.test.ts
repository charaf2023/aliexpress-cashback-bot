import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('notification detail read-service safety', () => {
  const source = readFileSync(fileURLToPath(new URL('./notification-read-service.ts', import.meta.url)), 'utf8')
  const migration = readFileSync(fileURLToPath(new URL('../../drizzle/0013_notification_retry_audit_view.sql', import.meta.url)), 'utf8')

  it('selects explicit safe operational and audit columns', () => {
    expect(source).toContain('n.event_type')
    expect(source).toContain('deliveryAttempts')
    expect(source).toContain('manualRetryUsed')
    expect(source).toContain('notification_retry_audit_safe')
    expect(source).not.toMatch(/select\s+\*/i)
  })

  it('does not return notification payload, destination, raw error, or customer identity', () => {
    expect(source).not.toMatch(/\bpayload\b/i)
    expect(source).not.toMatch(/telegram_user_id|chat_id|destination|phone|wallet/i)
    expect(source).not.toContain('lastError:')
  })

  it('grants admin_readonly only SELECT on a whitelisted safe view', () => {
    expect(migration).toContain('CREATE OR REPLACE VIEW admin_actions_api.notification_retry_audit_safe')
    expect(migration).toContain('GRANT SELECT ON admin_actions_api.notification_retry_audit_safe TO admin_readonly')
    expect(migration).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|TRUNCATE)/i)
    expect(migration).not.toContain('admin_action_idempotency')
  })
})
