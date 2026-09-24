import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('./action-db', () => ({ createActionDatabase: () => ({ execute }) }))

import { markAllocationFailed, parseMarkAllocationFailedBody } from './allocation-failed'

const valid = {
  idempotencyKey: 'failed-key-000000001',
  reason: 'Provider confirmed that no value was delivered',
  failureCategory: 'provider_rejected',
  confirmNoValueDelivered: true,
} as const

describe('allocation confirmed-unpaid action service', () => {
  beforeEach(() => execute.mockReset())

  it('accepts only controlled categories and an explicit true attestation', () => {
    expect(parseMarkAllocationFailedBody(valid)).toEqual(valid)
    for (const change of [
      { failureCategory: 'unknown' }, { failureCategory: 'uncertain' },
      { failureCategory: 'timeout' }, { failureCategory: 'maybe_paid' },
      { failureCategory: '' }, { confirmNoValueDelivered: false },
      { confirmNoValueDelivered: undefined }, { reason: 'x' },
      { actor: 'fake-browser-actor' },
    ]) expect(parseMarkAllocationFailedBody({ ...valid, ...change })).toBeNull()
  })

  it('maps only the safe procedure result and omits all sensitive fields', async () => {
    execute.mockResolvedValue({ rows: [{
      result_code: 'failed_recorded', resulting_state: 'failed',
      failed_at: new Date('2026-09-24T10:00:00Z'), failure_category: 'provider_rejected',
      destination_data: 'SENSITIVE',
    }] })
    await expect(markAllocationFailed({
      withdrawalId: 1, allocationId: 2, actorSubject: 'access-subject-123',
      actorEmail: 'finance@example.invalid', actorRole: 'finance', requestId: 'request-safe',
      ...valid,
    }, { ADMIN_ACTIONS_DATABASE_URL: 'unused' })).resolves.toEqual({
      resultCode: 'failed_recorded', resultingState: 'failed',
      failedAt: '2026-09-24T10:00:00.000Z', failureCategory: 'provider_rejected',
    })
  })

  it('fails closed on an unsupported procedure result', async () => {
    execute.mockResolvedValue({ rows: [{ result_code: 'released_cashback' }] })
    await expect(markAllocationFailed({
      withdrawalId: 1, allocationId: 2, actorSubject: 'access-subject-123',
      actorEmail: null, actorRole: 'finance', requestId: 'request-safe', ...valid,
    }, { ADMIN_ACTIONS_DATABASE_URL: 'unused' })).rejects.toThrow('unsupported result')
  })
})
