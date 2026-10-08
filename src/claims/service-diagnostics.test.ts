import { beforeEach, describe, expect, it, vi } from 'vitest'

type FailureStage =
  | 'existing_claim_lookup_failed'
  | 'provider_presence_lookup_failed'
  | 'claim_insert_failed'
  | 'claim_conflict_reload_failed'
  | null

const fixture = vi.hoisted(() => ({
  failureStage: null as FailureStage,
  claim: null as null | { id: number; orderId: string; userId: number; status: string },
  claimLookupCount: 0,
  insertConflict: false,
  error: null as unknown,
}))

const sensitiveOrderId = '90071992547409931234'
const sensitiveUserId = '71'
const sensitiveDatabaseUrl = 'postgresql://secret@example.invalid/database'

function databaseError() {
  return Object.assign(new Error(`query failed for ${sensitiveOrderId} and ${sensitiveUserId}`), {
    name: 'PostgresError',
    code: '23505',
    constraint: 'cashback_claims_order_id_unique',
    query: `insert into cashback_claims values (${sensitiveOrderId})`,
    parameters: [sensitiveOrderId, sensitiveUserId],
    databaseUrl: sensitiveDatabaseUrl,
  })
}

function fail(stage: Exclude<FailureStage, null>) {
  if (fixture.failureStage === stage) throw fixture.error ?? databaseError()
}

vi.mock('../db/client', () => ({
  createDatabase: () => ({
    select: (fields: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          if ('orderStatus' in fields) {
            const rows: Array<{ orderStatus: string }> = []
            return {
              then: (
                resolve: (value: typeof rows) => unknown,
                reject: (reason: unknown) => unknown,
              ) => {
                try {
                  fail('provider_presence_lookup_failed')
                  return Promise.resolve(rows).then(resolve, reject)
                } catch (error) {
                  return Promise.reject(error).then(resolve, reject)
                }
              },
            }
          }

          fixture.claimLookupCount += 1
          const stage = fixture.claimLookupCount === 1
            ? 'existing_claim_lookup_failed'
            : 'claim_conflict_reload_failed'
          return {
            limit: async () => {
              fail(stage)
              return fixture.claim
                ? [{ id: fixture.claim.id, userId: fixture.claim.userId, status: fixture.claim.status }]
                : []
            },
          }
        },
      }),
    }),
    insert: () => ({
      values: (value: { orderId: string; userId: number; status: string }) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            fail('claim_insert_failed')
            if (fixture.insertConflict) return []
            fixture.claim = {
              id: 1,
              orderId: value.orderId,
              userId: value.userId,
              status: value.status,
            }
            return [{ status: value.status }]
          },
        }),
      }),
    }),
  }),
}))

import { claimOrderForUser } from './service'

const env = { DATABASE_URL: 'unused' }

function parsedDiagnostic(error: { mock: { calls: unknown[][] } }) {
  expect(error).toHaveBeenCalledTimes(1)
  const serialized = String(error.mock.calls[0]?.[0])
  expect(serialized).not.toContain(sensitiveOrderId)
  expect(serialized).not.toContain(sensitiveUserId)
  expect(serialized).not.toContain(sensitiveDatabaseUrl)
  expect(serialized).not.toContain('insert into')
  expect(serialized).not.toContain('parameters')
  return JSON.parse(serialized) as Record<string, unknown>
}

describe('order-claim safe database diagnostics', () => {
  beforeEach(() => {
    fixture.failureStage = null
    fixture.claim = null
    fixture.claimLookupCount = 0
    fixture.insertConflict = false
    fixture.error = null
    vi.restoreAllMocks()
  })

  it.each([
    'existing_claim_lookup_failed',
    'provider_presence_lookup_failed',
    'claim_insert_failed',
  ] as const)('logs the safe %s stage and rethrows unchanged', async (stage) => {
    fixture.failureStage = stage
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(claimOrderForUser(sensitiveOrderId, Number(sensitiveUserId), env))
      .rejects.toThrow(`query failed for ${sensitiveOrderId}`)

    expect(parsedDiagnostic(error)).toEqual({
      event: 'order_claim_database_failure',
      stage,
      sqlstate: '23505',
      constraint: 'cashback_claims_order_id_unique',
      error_class: 'PostgresError',
    })
  })

  it('logs a conflict reload failure without exposing conflict inputs', async () => {
    fixture.insertConflict = true
    fixture.failureStage = 'claim_conflict_reload_failed'
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(claimOrderForUser(sensitiveOrderId, Number(sensitiveUserId), env))
      .rejects.toThrow(`query failed for ${sensitiveOrderId}`)

    expect(parsedDiagnostic(error)).toMatchObject({
      event: 'order_claim_database_failure',
      stage: 'claim_conflict_reload_failed',
    })
  })

  it('omits malformed SQLSTATE, constraint, and error-class metadata', async () => {
    fixture.failureStage = 'existing_claim_lookup_failed'
    fixture.error = Object.assign(new Error('sensitive'), {
      name: 'Postgres Error with spaces',
      code: 'not-a-sqlstate',
      constraint: 'unsafe constraint name',
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(claimOrderForUser(sensitiveOrderId, Number(sensitiveUserId), env))
      .rejects.toThrow('sensitive')

    expect(parsedDiagnostic(error)).toEqual({
      event: 'order_claim_database_failure',
      stage: 'existing_claim_lookup_failed',
    })
  })

  it('preserves awaiting-order creation and ownership semantics', async () => {
    await expect(claimOrderForUser(sensitiveOrderId, 71, env)).resolves.toMatchObject({
      result: 'awaiting_order',
      claimCreated: true,
      claimStatus: 'awaiting_order',
    })
    await expect(claimOrderForUser(sensitiveOrderId, 71, env)).resolves.toMatchObject({
      result: 'existing_claim',
      claimCreated: false,
    })
    await expect(claimOrderForUser(sensitiveOrderId, 72, env)).resolves.toMatchObject({
      result: 'already_claimed',
      claimSuccessful: false,
    })
    expect(fixture.claim?.userId).toBe(71)
  })
})
