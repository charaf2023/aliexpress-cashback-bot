import { describe, expect, it } from 'vitest'
import { customerMethodPresentation, defaultMethodPresentation, parseMethodPresentation } from './method-presentation'

describe('withdrawal processor-owned form presentation', () => {
  it.each(['usdt_wallet', 'mobile_topup'] as const)('keeps exact required keys for %s while localizing copy', processor => {
    const config = defaultMethodPresentation(processor, 'English name', 'English instructions')
    expect(parseMethodPresentation(config, processor)).not.toBeNull()
    const keys = processor === 'usdt_wallet' ? ['walletNetwork', 'walletAddress'] : ['phoneNumber', 'mobileOperator']
    for (const locale of ['ar', 'en', 'fr'] as const) {
      const customer = customerMethodPresentation(config, processor, locale)
      expect(customer.fields.map(field => field.key)).toEqual(keys)
      expect(customer.fields.every(field => field.required && field.label.length > 0 && field.help.length > 0)).toBe(true)
      expect(customer.displayName).toBe(config.name[locale])
      expect(customer.customerInstructions).toBe(config.instructions[locale])
    }
    expect(config.name.ar).not.toBe(config.name.en)
  })

  it('allows Admin to reorder presentation but not rename, omit, duplicate, or invent a machine key', () => {
    const config = defaultMethodPresentation('usdt_wallet', 'USDT', 'Wallet')
    config.fields[0]!.order = 20
    config.fields[1]!.order = 10
    expect(customerMethodPresentation(config, 'usdt_wallet', 'en').fields.map(field => field.key))
      .toEqual(['walletAddress', 'walletNetwork'])
    expect(parseMethodPresentation(config, 'usdt_wallet')).not.toBeNull()
    expect(parseMethodPresentation({ ...config, fields: [config.fields[0]] }, 'usdt_wallet')).toBeNull()
    expect(parseMethodPresentation({ ...config, fields: [config.fields[0], config.fields[0]] }, 'usdt_wallet')).toBeNull()
    expect(parseMethodPresentation({ ...config, fields: [{ ...config.fields[0], key: 'account_number' }, config.fields[1]] }, 'usdt_wallet')).toBeNull()
    expect(parseMethodPresentation(config, 'account_identifier')).toBeNull()
  })

  it('rejects missing locale copy, unsafe markup, and duplicate display order', () => {
    const config = defaultMethodPresentation('mobile_topup', 'Mobile', 'Phone')
    expect(parseMethodPresentation({ ...config, name: { ...config.name, ar: '' } }, 'mobile_topup')).toBeNull()
    expect(parseMethodPresentation({ ...config, instructions: { ...config.instructions, fr: '<script>' } }, 'mobile_topup')).toBeNull()
    expect(parseMethodPresentation({ ...config, fields: config.fields.map(field => ({ ...field, order: 10 })) }, 'mobile_topup')).toBeNull()
  })
})
