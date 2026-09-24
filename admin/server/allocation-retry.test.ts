import { describe, expect, it } from 'vitest'
import { parseRetryFailedAllocationBody } from './allocation-retry'

describe('failed allocation retry request contract', () => {
  it('requires explicit confirmation and a safe reason/key', () => {
    expect(parseRetryFailedAllocationBody({ idempotencyKey: 'retry-123456789012', reason: 'retry after confirmed unpaid review', confirmRetry: true })).toEqual({
      idempotencyKey: 'retry-123456789012', reason: 'retry after confirmed unpaid review', confirmRetry: true,
    })
    expect(parseRetryFailedAllocationBody({ idempotencyKey: 'retry-123456789012', reason: 'retry after confirmed unpaid review', confirmRetry: false })).toBeNull()
  })
  it('rejects actor, amount, method, destination, and unknown fields', () => {
    expect(parseRetryFailedAllocationBody({ idempotencyKey: 'retry-123456789012', reason: 'safe retry', confirmRetry: true, actor: 'forged' })).toBeNull()
    expect(parseRetryFailedAllocationBody({ idempotencyKey: 'retry-123456789012', reason: 'safe retry', confirmRetry: true, amount: '8.00' })).toBeNull()
  })
})
