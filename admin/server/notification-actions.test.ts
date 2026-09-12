import { describe, expect, it } from 'vitest'
import { validateActionRequest } from './action-security'

describe('notification retry action contract', () => {
  it('requires a strong idempotency key and accepts a reason field', () => {
    expect(validateActionRequest({ idempotencyKey: 'request-1234567890', reason: 'retry for delivery review' }).ok).toBe(true)
  })
  it('rejects untrusted action fields', () => {
    expect(validateActionRequest({ idempotencyKey: 'request-1234567890', reason: 'safe reason', actor: 'fake' }).ok).toBe(false)
  })
})

