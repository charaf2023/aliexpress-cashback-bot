import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const { execute, limit, balance } = vi.hoisted(() => ({ execute: vi.fn(), limit: vi.fn(), balance: vi.fn() }))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({
  execute, select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
}) }))
vi.mock('../../src/cashback/balance', async original => ({
  ...await original<typeof import('../../src/cashback/balance')>(), getUserUsdCashbackBalance: balance,
}))
import { createWithdrawalRequest, normalizeWithdrawalExpectedAmountUsd } from '../../src/withdrawals/service'
const env = { DATABASE_URL: 'unused' }
const input = { userId: 1, destination: { payoutMethod: 'usdt_wallet' as const, walletAddress: 'SYNTHETIC-NOT-A-WALLET', walletNetwork: 'SYNTHETIC' }, expectedAmountUsd: '5.125001' }
beforeEach(() => {
  execute.mockReset()
    .mockResolvedValueOnce({ rows: [
      { setting_code: 'customer_share_bps', integer_value: 3000, numeric_value: null, version_id: 1 },
      { setting_code: 'minimum_withdrawal_usd', integer_value: null, numeric_value: '5.000000', version_id: 1 },
    ] })
    .mockResolvedValue({ rows: [{ withdrawal_request_id: 1, status: 'requested', requested_amount_usd: '5.125001', item_count: 2 }] })
  limit.mockReset().mockResolvedValue([])
  balance.mockReset().mockResolvedValue({ availableUsd: '5.125001', minimumWithdrawalUsd: '5', remainingToMinimumUsd: '0', canRequestWithdrawal: true })
})
describe('existing customer withdrawal reservation regression', () => {
  it('delegates atomic deterministic USD reservation to the hardened database authority', async () => {
    expect(await createWithdrawalRequest(input, env)).toMatchObject({ successful: true, requestedAmountUsd: '5.125001', reservedItemCount: 2 })
    const query = execute.mock.calls
      .map(([statement]) => new PgDialect().sqlToQuery(statement as never))
      .find(statement => statement.sql.includes('cashly_runtime_api.create_withdrawal_request'))
    expect(query).toBeDefined()
    if (!query) throw new Error('Withdrawal reservation query was not executed.')
    expect(query.sql).toContain('select * from cashly_runtime_api.create_withdrawal_request')
    expect(query.params).toContain('5.125001')
    const authority = readFileSync(resolve('drizzle/0053_cashly_runtime_least_privilege.sql'), 'utf8')
    expect(authority).toContain('ORDER BY i.id FOR UPDATE OF i')
    expect(authority).toContain("i.source_currency = 'USD'")
    expect(authority).toContain("SET state='reserved_for_withdrawal'")
    expect(authority).toContain('INSERT INTO public.withdrawal_request_items')
    expect(authority).toContain("RAISE EXCEPTION 'withdrawal_reservation_conflict'")
    expect(authority).toContain("RAISE EXCEPTION 'withdrawal_mapping_conflict'")
  })
  it('does not reserve again when an active request exists', async () => {
    limit.mockResolvedValue([{ id: 1 }])
    expect(await createWithdrawalRequest(input, env)).toMatchObject({ result: 'active_request', successful: false })
    expect(execute.mock.calls.map(([statement]) => new PgDialect().sqlToQuery(statement as never).sql)
      .some(statement => statement.includes('cashly_runtime_api.create_withdrawal_request'))).toBe(false)
  })
  it('preserves exact decimal input and rejects numeric overrides', () => {
    expect(normalizeWithdrawalExpectedAmountUsd('999999999999999999.125001')).toBe('999999999999999999.125001')
    expect(() => normalizeWithdrawalExpectedAmountUsd(5.125001)).toThrow()
  })
  it('keeps existing processing request-only and payout existence guards intact', () => {
    const source = readFileSync(resolve('src/admin/withdrawals.ts'), 'utf8')
    const processing = source.slice(source.indexOf('export async function markWithdrawalProcessing'), source.indexOf('export async function markWithdrawalRejected'))
    expect(processing).toContain("request.status = 'requested'")
    expect(processing).not.toMatch(/update\s+cashback_items|insert\s+into\s+withdrawal_payouts|sendMessage/i)
    const failure = source.slice(source.indexOf('export async function markWithdrawalFailed'), source.indexOf('async function alreadyPaidResult'))
    expect(failure).toContain('from withdrawal_payouts payout')
    expect(failure).toContain('not exists')
  })
})
