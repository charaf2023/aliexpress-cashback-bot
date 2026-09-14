import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(resolve('drizzle/0014_notification_acknowledgement.sql'), 'utf8')
const acknowledgementFunction = migration.slice(
  migration.indexOf('CREATE OR REPLACE FUNCTION admin_actions_api.acknowledge_failed_notification'),
  migration.indexOf('ALTER FUNCTION admin_actions_api.acknowledge_failed_notification'),
)
const retryFunction = migration.slice(
  migration.indexOf('CREATE OR REPLACE FUNCTION admin_actions_api.retry_failed_notification'),
  migration.indexOf('ALTER FUNCTION admin_actions_api.retry_failed_notification'),
)

describe('notification acknowledgement migration', () => {
  it('stores one acknowledgement per notification without changing outbox delivery state', () => {
    expect(migration).toContain('notification_id integer PRIMARY KEY')
    expect(acknowledgementFunction).toContain('FOR UPDATE')
    expect(acknowledgementFunction).toContain("n_status <> 'failed'")
    expect(acknowledgementFunction).toContain('n_attempts <= 8')
    expect(acknowledgementFunction).toContain('manual_retries < 1')
    expect(acknowledgementFunction).not.toMatch(/UPDATE\s+public\.customer_notification_outbox/i)
    expect(acknowledgementFunction).toContain("RETURN QUERY SELECT 'acknowledged'::text, 'failed'::text")
  })

  it('serializes acknowledgement and retry decisions at the database boundary', () => {
    const sharedLock = "concat_ws(':', 'notification.decision', p_notification_id::text)"
    expect(acknowledgementFunction).toContain(sharedLock)
    expect(retryFunction).toContain(sharedLock)
    expect(retryFunction).toContain('admin_actions_api.notification_acknowledgements')
    expect(retryFunction).toContain("WHEN acknowledgements > 0 THEN 'acknowledged'")
  })

  it('replays completed requests safely without turning rejected replays into success', () => {
    expect(acknowledgementFunction).toContain("idem_status = 'completed'")
    expect(acknowledgementFunction).toContain('idem_response_code = 404')
    expect(acknowledgementFunction).toContain("RETURN QUERY SELECT 'not_acknowledgeable'::text")
  })

  it('uses hardened SECURITY DEFINER functions and least-privilege grants', () => {
    expect(acknowledgementFunction).toContain('SECURITY DEFINER')
    expect(acknowledgementFunction).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(acknowledgementFunction).not.toMatch(/EXECUTE\s+FORMAT|\bEXECUTE\b/i)
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toContain('REVOKE ALL ON FUNCTION admin_actions_api.acknowledge_failed_notification')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION admin_actions_api.acknowledge_failed_notification')
    expect(migration).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|TRUNCATE).*TO admin_actions/i)
  })

  it('exposes only whitelisted acknowledgement and action-audit views to admin_readonly', () => {
    expect(migration).toContain('notification_acknowledgements_safe')
    expect(migration).toContain('notification_action_audit_safe')
    expect(migration).toContain('GRANT SELECT ON admin_actions_api.notification_acknowledgements_safe TO admin_readonly')
    expect(migration).toContain('GRANT SELECT ON admin_actions_api.notification_action_audit_safe TO admin_readonly')
    expect(migration).not.toMatch(/payload|destination|telegram_user_id|wallet|phone/i)
  })
})
