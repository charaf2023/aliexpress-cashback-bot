import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { logAdminOperationalEvent } from './observability'

describe('admin notification observability', () => {
  it('logs only the typed sanitized operational envelope', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    logAdminOperationalEvent({ event:'notification.retry',requestId:'request-1',notificationId:7,outcome:'conflict',durationMs:12,actorCapability:'support' })
    const logged = JSON.parse(String(spy.mock.calls[0][0]))
    expect(logged).toEqual({ event:'notification.retry',component:'admin_worker',operation:'notification.retry',outcome:'conflict',duration_ms:12,actor_capability:'support' })
    expect(logged).not.toHaveProperty('requestId')
    expect(logged).not.toHaveProperty('notificationId')
    expect(logged).not.toHaveProperty('payload')
    expect(logged).not.toHaveProperty('destination')
    spy.mockRestore()
  })

  it('does not define sensitive logging fields', () => {
    const source = readFileSync(fileURLToPath(new URL('./observability.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/^\s*(?:csrf|jwt|authorization|database_url|payload|destination)\??:/im)
  })
})
