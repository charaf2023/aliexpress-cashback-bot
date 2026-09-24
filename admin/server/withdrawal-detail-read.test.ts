import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({ execute }) }))
import { getWithdrawalDetail } from './read-service'
const row = {
  id: 1, requested_amount_usd: '5.1250003', payout_method: 'usdt_wallet', allocation_model: 'legacy_single', status: 'requested',
  requested_at: '2026-09-15T10:00:00Z', updated_at: '2026-09-15T10:00:00Z', processing_at: null, rejected_at: null,
  wallet_address: 'SYNTHETIC-PRIVATE-ADDRESS', wallet_network: 'SYNTHETIC', phone_number: null,
  mobile_operator: null, telegram_user_id: 'SYNTHETIC-PRIVATE-USER', item_count: 2,
  owner_mismatch_count: 0, other_active_mapping_count: 0, reserved_count: 2, available_count: 0, mapped_snapshot_total: '5.1250003',
  mapped_current_total: '5.1250003', reserved_cashback_total: '5.1250003',
  mapped_total_matches: true, amounts_valid: true, payout_exists: false,
  legacy_supported_method: true, legacy_destination_complete: true,
}
beforeEach(() => execute.mockReset())
describe('safe withdrawal detail read model', () => {
  it('returns masked destination, exact snapshots, states and whitelisted audit history only', async () => {
    execute.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [{ state: 'reserved_for_withdrawal', snapshot_amount: '5.1250003', current_amount: '5.1250003', source_currency: 'USD', payload: 'FORBIDDEN' }] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ occurred_at: '2026-09-15T10:00:00Z', actor_email: 'operator@example.invalid', actor_role: 'operations', action_type: 'withdrawal.start_processing', request_id: 'safe-reference', reason: 'Begin handling', outcome: 'completed', before_state: 'requested', after_state: 'processing', error_category: null, jwt: 'FORBIDDEN', payload: 'FORBIDDEN' }] })
    const result = await getWithdrawalDetail(1, { DATABASE_URL: 'unused' })
    expect(result).toMatchObject({
      amountUsd: '5.1250003', mappedSnapshotTotalUsd: '5.1250003',
      startProcessingEligible: true, rejectionEligible: true, cashbackReleased: false,
      payoutExists: false, processingAt: null, rejectedAt: null,
    })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('SYNTHETIC-PRIVATE')
    expect(serialized).not.toContain('FORBIDDEN')
    expect(serialized).not.toMatch(/wallet_address|phone_number|telegram_user_id|payload|jwt/)
    expect(result?.mappedItems[0].state).toBe('reserved_for_withdrawal')
    expect(result?.actionHistory[0].reason).toBe('Begin handling')
    expect(result?.allocationSummary.model).toBe('legacy')
    const queries = execute.mock.calls.map(call => new PgDialect().sqlToQuery(call[0]))
    expect(queries[3].sql).toContain('admin_actions_api.withdrawal_action_audit_safe')
    expect(queries[3].params).toContain('1')
    expect(queries.every(query => !/\b(insert|update|delete|truncate)\b/i.test(query.sql))).toBe(true)
  })

  it('returns split allocations with timestamps, exact consistency, and masked destination data only', async () => {
    execute.mockResolvedValueOnce({ rows: [{
      ...row,
      payout_method: 'allocations',
      allocation_model: 'split',
      status: 'processing',
      processing_at: '2026-09-15T10:05:00Z',
      requested_amount_usd: '10.27',
      mapped_snapshot_total: '10.27',
      mapped_current_total: '10.27',
      reserved_cashback_total: '10.27',
    }] }).mockResolvedValueOnce({ rows: [
      { state: 'reserved_for_withdrawal', snapshot_amount: '10.27', current_amount: '10.27', source_currency: 'USD' },
    ] }).mockResolvedValueOnce({ rows: [
      {
        id: 21, withdrawal_request_id: 1, method_code_snapshot: 'usdt_wallet',
        method_display_name_snapshot: 'USDT', payout_currency_snapshot: 'USDT',
        destination_type_snapshot: 'usdt_wallet', amount_usd: '2.27', state: 'processing',
        created_at: '2026-09-15T10:00:00Z', updated_at: '2026-09-15T10:05:00Z',
        processing_at: '2026-09-15T10:05:00Z', paid_at: null, failed_at: null, cancelled_at: null,
        masked_destination: 'TQ8\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u20227Ks', destination_context: 'TRC20',
        destination_label: 'Wallet', destination_context_label: 'Network',
        amount_valid: true, method_snapshot_valid: true, destination_snapshot_valid: true,
        destination_data: { walletAddress: 'FORBIDDEN-WALLET' },
      },
      {
        id: 22, withdrawal_request_id: 1, method_code_snapshot: 'mobile_topup',
        method_display_name_snapshot: 'Mobile Top-up', payout_currency_snapshot: 'DZD',
        destination_type_snapshot: 'mobile_topup', amount_usd: '8', state: 'processing',
        created_at: '2026-09-15T10:00:00Z', updated_at: '2026-09-15T10:05:00Z',
        processing_at: '2026-09-15T10:05:00Z', paid_at: null, failed_at: null, cancelled_at: null,
        masked_destination: '05\u2022\u2022\u2022\u2022\u2022\u202221', destination_context: 'Djezzy',
        destination_label: 'Phone', destination_context_label: 'Operator',
        amount_valid: true, method_snapshot_valid: true, destination_snapshot_valid: true,
        phone_number: 'FORBIDDEN-PHONE',
      },
    ] }).mockResolvedValueOnce({ rows: [] })

    const result = await getWithdrawalDetail(1, { DATABASE_URL: 'unused' })
    expect(result?.allocationSummary).toMatchObject({
      model: 'split', valid: true, allocatedTotalUsd: '10.27',
      remainingUnallocatedUsd: '0', overallocatedUsd: '0', reservedCashbackUsd: '10.27',
      reconciliationState: 'processing', parentFinalizationEligible: false,
      parentFinalizationReason: 'allocations_not_all_paid',
    })
    expect(result?.allocations[0]).toMatchObject({
      destinationLabel: 'Wallet', destination: 'TQ8\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u20227Ks',
      destinationContextLabel: 'Network', destinationContext: 'TRC20',
      processingAt: '2026-09-15T10:05:00.000Z', payoutEvidence: null,
      markPaidUsdtEligible: true, markPaidUsdtEligibilityReason: 'eligible',
      markPaidMobileEligible: false, markPaidMobileEligibilityReason: 'wrong_method',
      reconciliation: {
        state: 'processing', failurePotentiallyEligible: true,
        failureEligibilityReason: 'potentially_eligible', requiresRecovery: false,
      },
      consistency: { valid: true, warnings: [] },
    })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('FORBIDDEN')
    expect(serialized).not.toMatch(/destination_data|walletAddress|phone_number/)
    expect(result?.allocations[1]).toMatchObject({
      markPaidUsdtEligible: false, markPaidUsdtEligibilityReason: 'wrong_method',
      markPaidMobileEligible: true, markPaidMobileEligibilityReason: 'eligible',
    })
  })
  it('returns not-found without additional queries', async () => {
    execute.mockResolvedValueOnce({ rows: [] })
    expect(await getWithdrawalDetail(1, { DATABASE_URL: 'unused' })).toBeNull()
    expect(execute).toHaveBeenCalledTimes(1)
  })
})
