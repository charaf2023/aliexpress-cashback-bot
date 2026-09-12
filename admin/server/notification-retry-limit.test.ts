import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('manual notification retry limit', () => {
  const sql = readFileSync(fileURLToPath(new URL('../../drizzle/0012_retry_attempt_policy.sql', import.meta.url)), 'utf8')

  it('ties the one-manual-retry limit to completed notification audit state', () => {
    expect(sql).toContain("action_type = 'notification.retry'")
    expect(sql).toContain("target_reference = p_notification_id::text")
    expect(sql).toContain("outcome = 'completed'")
    expect(sql).toContain('manual_retries >= 1')
  })

  it('cannot be bypassed with another actor, reason, or idempotency key', () => {
    const start = sql.indexOf('SELECT count(*)::integer INTO manual_retries')
    const manualCount = sql.slice(start, sql.indexOf(';', start))
    expect(manualCount).not.toMatch(/p_actor_subject|p_actor_email|p_actor_role|p_reason|p_idempotency_key/)
  })

  it('serializes concurrent target transitions and keeps delivery attempts bounded', () => {
    expect(sql).toContain('pg_advisory_xact_lock')
    expect(sql).toContain('FOR UPDATE')
    expect(sql).toContain('attempt_count = 8 AND manual_retries = 0')
    expect(sql).toContain('n_attempts > 8')
  })
})
