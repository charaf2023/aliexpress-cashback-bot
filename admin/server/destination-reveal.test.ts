import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('./action-db', () => ({
  createActionDatabase: () => ({ execute }),
}))

import {
  parseDestinationRevealBody,
  revealWithdrawalAllocationDestination,
} from './destination-reveal'

describe('destination reveal action service', () => {
  beforeEach(() => execute.mockReset())

  it('accepts only one bounded, trimmed plain-text reason', () => {
    expect(parseDestinationRevealBody({ reason: '  Preparing payout  ' }))
      .toEqual({ reason: 'Preparing payout' })
    for (const value of [
      null, {}, { reason: 'xx' }, { reason: 'x'.repeat(501) },
      { reason: 'valid reason', actor: 'fake' },
      { reason: 'bad\u0000reason' },
    ]) expect(parseDestinationRevealBody(value)).toBeNull()
  })

  it.each([
    ['usdt_wallet', {
      walletAddress: 'SYNTHETIC-WALLET',
      walletNetwork: 'TRC20',
    }, {
      type: 'usdt_wallet',
      walletAddress: 'SYNTHETIC-WALLET',
      walletNetwork: 'TRC20',
    }],
    ['mobile_topup', {
      phoneNumber: '0000000000',
      mobileOperator: 'Synthetic Operator',
    }, {
      type: 'mobile_topup',
      phoneNumber: '0000000000',
      mobileOperator: 'Synthetic Operator',
    }],
  ] as const)('maps only the explicit %s response DTO', async (destinationType, destinationData, expected) => {
    execute.mockResolvedValue({ rows: [{
      result_code: 'revealed',
      method_code: 'synthetic_method',
      destination_type: destinationType,
      destination_data: destinationData,
      ignored_secret: 'must-not-map',
    }] })
    await expect(revealWithdrawalAllocationDestination({
      withdrawalId: 1, allocationId: 2, actorSubject: 'subject-123',
      actorEmail: null, actorRole: 'finance', requestId: 'request-123',
      reason: 'Preparing payout',
    }, { ADMIN_ACTIONS_DATABASE_URL: 'unused' })).resolves.toEqual({
      resultCode: 'revealed',
      methodCode: 'synthetic_method',
      destination: expected,
    })
  })

  it('rejects an unexpected function response rather than leaking arbitrary data', async () => {
    execute.mockResolvedValue({ rows: [{
      result_code: 'revealed',
      method_code: 'bad',
      destination_type: 'unknown',
      destination_data: { secret: 'hidden' },
    }] })
    await expect(revealWithdrawalAllocationDestination({
      withdrawalId: 1, allocationId: 2, actorSubject: 'subject-123',
      actorEmail: null, actorRole: 'finance', requestId: 'request-123',
      reason: 'Preparing payout',
    }, { ADMIN_ACTIONS_DATABASE_URL: 'unused' })).rejects.toThrow(
      'Destination reveal returned an invalid destination.',
    )
  })
})
