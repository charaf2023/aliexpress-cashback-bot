import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase } from '../db/client'
import { createCustomerIdentityStore, pendingIdentityId } from './identity-store'

vi.mock('../db/client', () => ({ createDatabase: vi.fn() }))

const execute = vi.fn()

beforeEach(() => {
  execute.mockReset()
  vi.mocked(createDatabase).mockReturnValue({ execute } as never)
})

describe('pending identity bigint IDs', () => {
  it.each([
    ['123', '123'],
    ['9007199254740993', '9007199254740993'],
    [9007199254740993n, '9007199254740993'],
  ])('preserves a valid database bigint ID without Number coercion', (input, expected) => {
    expect(pendingIdentityId(input)).toBe(expected)
  })

  it.each([undefined, null, '', '0', '-1', '+1', '01', '1.0', ' 1', 123])(
    'rejects a malformed or non-canonical pending identity ID: %s',
    (input) => expect(() => pendingIdentityId(input)).toThrow('Pending identity could not be created.'),
  )

  it.each(['123', '9007199254740993'])(
    'returns the exact Neon bigint string from createPending: %s',
    async (id) => {
      execute.mockResolvedValueOnce({ rows: [{ id }] })
      const store = createCustomerIdentityStore({ DATABASE_URL: 'unused' })
      const result = await store.createPending({
        tokenHash: 't'.repeat(43),
        csrfHash: 'c'.repeat(43),
        identity: { provider: 'google', subject: 'subject' },
        locale: 'en',
        returnPath: '/app',
        createdAt: new Date('2026-10-08T12:00:00Z'),
        expiresAt: new Date('2026-10-08T12:10:00Z'),
      })
      expect(result).toBe(id)
    },
  )
})
