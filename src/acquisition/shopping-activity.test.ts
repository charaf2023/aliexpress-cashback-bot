import { describe, expect, it, vi } from 'vitest'
import { createCustomerShoppingOffers } from '../customer-web/actions'

const env = { ACQUISITION_TRACKING_ENABLED:'true' } as never
const product = 'https://www.aliexpress.com/item/1005000000000000.html'

describe('truthful shopping-offer activity', () => {
  it('records a successful Web offer generation without storing the product or affiliate URL', async () => {
    const generate = vi.fn().mockResolvedValue([
      { key:'standard',label:'Standard',affiliateUrl:'https://s.click.aliexpress.com/offer-one' },
      { key:'coins',label:'Coins',affiliateUrl:'https://s.click.aliexpress.com/offer-two' },
    ])
    const record = vi.fn().mockResolvedValue(undefined)
    await expect(createCustomerShoppingOffers(7, product, env, { generate, record })).resolves.toHaveLength(2)
    expect(record).toHaveBeenCalledWith(7, 'web', 2, env)
    expect(JSON.stringify(record.mock.calls)).not.toContain(product)
    expect(JSON.stringify(record.mock.calls)).not.toContain('offer-one')
  })

  it('does not record failed generation and never lets analytics failure break shopping', async () => {
    const failedRecord = vi.fn()
    await expect(createCustomerShoppingOffers(7, product, env, {
      generate:vi.fn().mockRejectedValue(new Error('provider failed')), record:failedRecord,
    })).rejects.toThrow('temporary_failure')
    expect(failedRecord).not.toHaveBeenCalled()

    const warning=vi.spyOn(console,'warn').mockImplementation(()=>undefined)
    await expect(createCustomerShoppingOffers(7, product, env, {
      generate:vi.fn().mockResolvedValue([{ key:'standard',label:'Standard',affiliateUrl:'https://aliexpress.com/offer' }]),
      record:vi.fn().mockRejectedValue(new Error('analytics unavailable')),
    })).resolves.toHaveLength(1)
    expect(warning).toHaveBeenCalledWith('Web shopping activity capture failed.', { error_category:'acquisition_storage' })
    warning.mockRestore()
  })
})
