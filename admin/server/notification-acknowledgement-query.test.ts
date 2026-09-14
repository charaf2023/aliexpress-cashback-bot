import { describe, expect, it } from 'vitest'
import { parseNotificationPageInput } from './notification-query'

describe('notification acknowledgement filter', () => {
  it('accepts only safe acknowledgement URL values', () => {
    expect(parseNotificationPageInput(new URL('https://admin.test/api/admin/notifications?acknowledgement=acknowledged'))).toMatchObject({ acknowledgement:'acknowledged' })
    expect(parseNotificationPageInput(new URL('https://admin.test/api/admin/notifications?acknowledgement=unacknowledged'))).toMatchObject({ acknowledgement:'unacknowledged' })
    expect(parseNotificationPageInput(new URL('https://admin.test/api/admin/notifications?acknowledgement=payload'))).toBeNull()
  })
})
