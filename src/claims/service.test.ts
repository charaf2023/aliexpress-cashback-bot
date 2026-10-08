import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'

const fixture = vi.hoisted(() => ({
  claim: null as null | { id: number; orderId: string; userId: number; status: string },
  affiliateStatuses: [] as string[],
  insertCount: 0,
  insertQuery: null as SQL | null,
  updateCount: 0,
}))

vi.mock('../db/client', () => ({
  createDatabase: () => ({
    select: (fields: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          const rows = 'orderStatus' in fields
            ? fixture.affiliateStatuses.map((orderStatus) => ({ orderStatus }))
            : fixture.claim ? [{ id: fixture.claim.id, userId: fixture.claim.userId, status: fixture.claim.status }] : []
          return { limit: async () => rows, then: (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve) }
        },
      }),
    }),
    execute: async (query: SQL) => {
      fixture.insertQuery = query
      if (fixture.claim) return { rows: [] }
      fixture.insertCount += 1
      const status = fixture.affiliateStatuses.length > 0 ? 'pending' : 'awaiting_order'
      fixture.claim = {
        id: 1,
        orderId: '90071992547409931234',
        userId: 71,
        status,
      }
      return { rows: [{ status }] }
    },
    update: () => ({ set: (value: { status: string }) => ({ where: () => ({ returning: async () => {
      if (!fixture.claim || fixture.claim.status !== 'expired_unverified') return []
      fixture.updateCount += 1
      fixture.claim.status = value.status
      return [{ status: value.status }]
    } }) }) }),
  }),
}))

import { claimOrderForUser } from './service'

const env = { DATABASE_URL: 'unused' }

describe('parent-order claim ownership', () => {
  beforeEach(() => {
    fixture.claim = null
    fixture.affiliateStatuses = []
    fixture.insertCount = 0
    fixture.insertQuery = null
    fixture.updateCount = 0
  })

  it('creates one awaiting parent claim and gives no cashback or financial entitlement', async () => {
    const result = await claimOrderForUser('90071992547409931234', 71, env)
    expect(result).toMatchObject({ result: 'awaiting_order', claimCreated: true, claimStatus: 'awaiting_order', eligibleSubOrderCount: 0 })
    expect(fixture.claim).toMatchObject({ orderId: '90071992547409931234', userId: 71, status: 'awaiting_order' })
    expect(fixture.insertCount).toBe(1)

    const insert = new PgDialect().sqlToQuery(fixture.insertQuery as SQL)
    expect(insert.sql).not.toMatch(/\"id\"/)
    expect(insert.sql).not.toContain('\"web_reference\"')
    expect(insert.sql).toContain('on conflict (\"order_id\") do nothing')
    expect(insert.params[0]).toBe('90071992547409931234')
    expect(typeof insert.params[0]).toBe('string')
  })

  it('is idempotent for the same owner and fails closed for a different owner', async () => {
    await claimOrderForUser('90071992547409931234', 71, env)
    await expect(claimOrderForUser('90071992547409931234', 71, env)).resolves.toMatchObject({ result: 'existing_claim', claimCreated: false })
    await expect(claimOrderForUser('90071992547409931234', 72, env)).resolves.toMatchObject({ result: 'already_claimed', claimSuccessful: false })
    expect(fixture.claim?.userId).toBe(71)
    expect(fixture.insertCount).toBe(1)
  })

  it('retries an expired claim only for its existing owner', async () => {
    fixture.claim = { id: 1, orderId: '90071992547409931234', userId: 71, status: 'expired_unverified' }
    await expect(claimOrderForUser('90071992547409931234', 72, env)).resolves.toMatchObject({ result: 'already_claimed' })
    expect(fixture.updateCount).toBe(0)
    await expect(claimOrderForUser('90071992547409931234', 71, env)).resolves.toMatchObject({ result: 'existing_claim', claimStatus: 'awaiting_order' })
    expect(fixture.updateCount).toBe(1)
    expect(fixture.claim.userId).toBe(71)
  })

  it('uses explicit eligible child evidence only to enter pending and never derives a child identifier', async () => {
    fixture.affiliateStatuses = ['Payment Completed', 'Buyer Confirmed Receipt']
    await expect(claimOrderForUser('90071992547409931234', 71, env)).resolves.toMatchObject({
      result: 'pending', claimStatus: 'pending', eligibleSubOrderCount: 2,
    })
    expect(fixture.claim?.orderId).toBe('90071992547409931234')
  })
})
