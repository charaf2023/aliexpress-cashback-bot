import { beforeEach, describe, expect, it, vi } from 'vitest'

const claimOrderForUser = vi.hoisted(() => vi.fn())
vi.mock('../claims/service', () => ({ claimOrderForUser }))

import { submitCustomerOrderClaim } from './actions'

const env = { DATABASE_URL: 'unused' } as never

describe('customer Web order claims', () => {
  beforeEach(() => claimOrderForUser.mockReset())

  it('preserves the canonical parent Order ID as a string and delegates to the shared service', async () => {
    claimOrderForUser.mockResolvedValue({ result: 'awaiting_order', claimCreated: true })
    const orderId = '90071992547409931234'
    await expect(submitCustomerOrderClaim(71, `  ${orderId}  `, env)).resolves.toMatchObject({ result: 'awaiting_order' })
    expect(claimOrderForUser).toHaveBeenCalledWith(orderId, 71, env)
  })

  it.each(['', '123', '123456789x', '1'.repeat(31), 123456789012345])('rejects malformed identifiers without reaching claim storage: %s', async (orderId) => {
    await expect(submitCustomerOrderClaim(71, orderId, env)).rejects.toThrow('invalid_order_id')
    expect(claimOrderForUser).not.toHaveBeenCalled()
  })

  it('does not accept invalid customer authority', async () => {
    await expect(submitCustomerOrderClaim(0, '12345678901234567890', env)).rejects.toThrow('invalid_customer')
    expect(claimOrderForUser).not.toHaveBeenCalled()
  })
})
