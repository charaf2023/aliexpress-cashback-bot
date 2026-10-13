import { describe, expect, it } from 'vitest'
import { parseNotificationPageInput } from './notification-query'

describe('notification operational filters', () => {
  it('accepts safe filter combinations and normalizes date boundaries', () => {
    expect(parseNotificationPageInput(new URL(
      'https://admin.test/api/admin/notifications?page=2&limit=25&search=42&status=failed&retry=eligible&manualRetry=unused&failureCategory=delivery_failed&stale=false&from=2026-09-01&to=2026-09-13',
    ))).toEqual({
      page: 2,
      limit: 25,
      search: '42',
      status: 'failed',
      retry: 'eligible',
      manualRetry: 'unused',
      failureCategory: 'delivery_failed',
      stale: 'false',
      from: '2026-08-31T23:00:00.000Z',
      to: '2026-09-13T22:59:59.999Z',
    })
  })

  it('rejects unsafe searches, unknown filters, invalid dates, and excessive limits', () => {
    expect(parseNotificationPageInput(new URL('https://admin.test/?search=payload-text'))).toBeNull()
    expect(parseNotificationPageInput(new URL('https://admin.test/?status=unknown'))).toBeNull()
    expect(parseNotificationPageInput(new URL('https://admin.test/?from=2026-09-14&to=2026-09-13'))).toBeNull()
    expect(parseNotificationPageInput(new URL('https://admin.test/?limit=101'))).toBeNull()
  })

  it('never accepts sensitive search dimensions', () => {
    const parsed = parseNotificationPageInput(new URL('https://admin.test/?page=1&limit=25'))
    expect(parsed).not.toHaveProperty('payload')
    expect(parsed).not.toHaveProperty('destination')
    expect(parsed).not.toHaveProperty('telegramUserId')
  })

  it('accepts manual-review and not-applicable lifecycle delivery states',()=>{
    expect(parseNotificationPageInput(new URL('https://admin.test/?status=manual_review'))?.status).toBe('manual_review')
    expect(parseNotificationPageInput(new URL('https://admin.test/?status=not_applicable'))?.status).toBe('not_applicable')
  })
})
