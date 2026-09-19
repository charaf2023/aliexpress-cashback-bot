import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('../../src/db/client', () => ({ createDatabase: () => ({ execute }) }))

import { listWithdrawals } from './read-service'

beforeEach(() => execute.mockReset())

describe('withdrawal list allocation summary query', () => {
  it('joins the allocation aggregate it selects and never reads destination JSON', async () => {
    execute
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] })

    expect(await listWithdrawals({ page: 1, limit: 25 }, { DATABASE_URL: 'unused' }))
      .toEqual({ items: [], page: 1, limit: 25, total: 0 })

    const query = new PgDialect().sqlToQuery(execute.mock.calls[1][0])
    expect(query.sql).toContain('allocation.allocation_count')
    expect(query.sql).toContain('from withdrawal_payout_allocations')
    expect(query.sql).toContain(') allocation')
    expect(query.sql).not.toContain('destination_data')
  })
})
