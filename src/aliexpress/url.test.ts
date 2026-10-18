import { describe, expect, it } from 'vitest'
import { extractAliExpressProduct, isCashlyAliExpressDestination, preserveCashlyAliExpressDestination, resolveAliExpressProductLink } from './url'

describe('promotion AliExpress destinations', () => {
  it.each([
    'https://aliexpress.com/item/1005001234567890.html?aff_fcid=keep',
    'https://www.aliexpress.com/item/1005001234567890.html?aff_fcid=keep&aff_fsk=keep-too',
    'https://a.aliexpress.com/_AbCdEf?aff_fcid=keep',
    'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=keep&aff_fsk=keep-too',
  ])('accepts and preserves the approved destination %s', (destination) => {
    expect(preserveCashlyAliExpressDestination(`  ${destination}  `)).toBe(destination)
    expect(isCashlyAliExpressDestination(destination)).toBe(true)
  })

  it.each([
    'https://example.com/item/1005001234567890.html',
    'javascript:alert(1)',
    'data:text/html,unsafe',
    'https://notaliexpress.com/item/1005001234567890.html',
    'https://subdomain.aliexpress.com/item/1005001234567890.html',
    'https://user:password@www.aliexpress.com/item/1005001234567890.html',
    'https://www.aliexpress.com:444/item/1005001234567890.html',
    'https://[malformed',
  ])('rejects unsafe destination %s', (destination) => {
    expect(preserveCashlyAliExpressDestination(destination)).toBeNull()
    expect(isCashlyAliExpressDestination(destination)).toBe(false)
  })

  it('keeps product-ID canonicalization separate from promotion destination validation', async () => {
    const affiliate = 'https://s.click.aliexpress.com/e/_AbCdEf?aff_fcid=keep'
    expect(extractAliExpressProduct(affiliate)).toBeNull()
    expect(preserveCashlyAliExpressDestination(affiliate)).toBe(affiliate)
    await expect(resolveAliExpressProductLink(affiliate)).rejects.toMatchObject({ reason: 'invalid' })
  })
})
