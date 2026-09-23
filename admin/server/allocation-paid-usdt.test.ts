import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('./action-db', () => ({ createActionDatabase: () => ({ execute }) }))

import { markUsdtAllocationPaid, parseMarkUsdtAllocationPaidBody } from './allocation-paid-usdt'

describe('USDT allocation paid action service', () => {
  beforeEach(() => execute.mockReset())

  it('accepts only the strict exact-decimal and evidence request DTO', () => {
    const valid = {
      idempotencyKey: 'payment-key-00000001', reason: 'External transfer confirmed',
      allocatedUsdConfirmation: '2.27', actualUsdtAmount: '2.27',
      externalReference: 'a'.repeat(64),
    }
    expect(parseMarkUsdtAllocationPaidBody(valid)).toEqual(valid)
    for (const value of [
      null, {}, { ...valid, actor: 'fake' }, { ...valid, reason: 'xx' },
      { ...valid, actualUsdtAmount: '2.27e0' }, { ...valid, actualUsdtAmount: '2.2700000000001' },
      { ...valid, externalReference: '<script>' },
    ]) expect(parseMarkUsdtAllocationPaidBody(value)).toBeNull()
  })

  it('maps only the explicit safe procedure result', async () => {
    execute.mockResolvedValue({ rows: [{
      result_code: 'paid_recorded', resulting_state: 'paid',
      paid_at: new Date('2026-09-23T00:00:00Z'), actual_payout_amount: '2.27',
      actual_payout_currency: 'USDT', masked_external_reference: '••••abcdef',
      ignored_destination: 'SENSITIVE',
    }] })
    await expect(markUsdtAllocationPaid({
      withdrawalId: 1, allocationId: 2, actorSubject: 'access-subject-123',
      actorEmail: 'finance@example.test', actorRole: 'finance', requestId: 'request-123',
      idempotencyKey: 'payment-key-00000001', reason: 'External transfer confirmed',
      allocatedUsdConfirmation: '2.27', actualUsdtAmount: '2.27',
      externalReference: 'a'.repeat(64),
    }, { ADMIN_ACTIONS_DATABASE_URL: 'unused' })).resolves.toEqual({
      resultCode: 'paid_recorded', resultingState: 'paid',
      paidAt: '2026-09-23T00:00:00.000Z', actualPayoutAmount: '2.27',
      actualPayoutCurrency: 'USDT', maskedExternalReference: '••••abcdef',
    })
  })

  it('fails closed on an unsupported database result', async () => {
    execute.mockResolvedValue({ rows: [{ result_code: 'sent_crypto' }] })
    await expect(markUsdtAllocationPaid({
      withdrawalId: 1, allocationId: 2, actorSubject: 'access-subject-123',
      actorEmail: null, actorRole: 'finance', requestId: 'request-123',
      idempotencyKey: 'payment-key-00000001', reason: 'External transfer confirmed',
      allocatedUsdConfirmation: '2.27', actualUsdtAmount: '2.27',
      externalReference: 'a'.repeat(64),
    }, { ADMIN_ACTIONS_DATABASE_URL: 'unused' })).rejects.toThrow('unsupported result')
  })
})
