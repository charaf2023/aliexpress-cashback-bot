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
  it('uses atomic deterministic USD item reservation and matching mappings', async () => {
    expect(await createWithdrawalRequest(input, env)).toMatchObject({ successful: true, requestedAmountUsd: '5.125001', reservedItemCount: 2 })
    const query = execute.mock.calls
      .map(([statement]) => new PgDialect().sqlToQuery(statement as never))
      .find(statement => statement.sql.includes('eligible as materialized'))
    expect(query).toBeDefined()
    if (!query) throw new Error('Withdrawal reservation query was not executed.')
    expect(query.sql).toContain('eligible as materialized')
    expect(query.sql).toContain('order by item.id')
    expect(query.sql).toContain('for update of item')
    expect(query.sql).toContain("item.source_currency = 'USD'")
    expect(query.sql).toContain("item.state = 'available'")
    expect(query.sql).toContain("state = 'reserved_for_withdrawal'")
    expect(query.sql).toContain('insert into withdrawal_request_items')
    expect(query.sql).toContain('reservation_assertion')
    expect(query.sql).toContain('(select count(*) from inserted_mappings) = guard.item_count')
    expect(query.params).toContain('5.125001')
  })
  it('does not reserve again when an active request exists', async () => {
    limit.mockResolvedValue([{ id: 1 }])
    expect(await createWithdrawalRequest(input, env)).toMatchObject({ result: 'active_request', successful: false })
    expect(execute.mock.calls.map(([statement]) => new PgDialect().sqlToQuery(statement as never).sql)
      .some(statement => statement.includes('eligible as materialized'))).toBe(false)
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
