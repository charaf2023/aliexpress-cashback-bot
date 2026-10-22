import { describe, expect, it } from 'vitest'
import { customerMethodPresentation, normalizeManualDestination, parseMethodPresentation } from './method-presentation'

const localized = (value: string) => ({ ar: value, en: value, fr: value })
const config = {
  version: 2,
  name: { ar: 'بريد الجزائر', en: 'Postal payout', fr: 'Paiement postal' },
  instructions: localized('Enter your destination'),
  fields: [
    { key: 'accountName', order: 10, required: true, type: 'text', validation: 'plain_text', label: localized('Name'), help: localized('Your name') },
    { key: 'accountNumber', order: 20, required: true, type: 'text', validation: 'account_identifier', label: localized('Account'), help: localized('Account number') },
    { key: 'branch', order: 30, required: false, type: 'select', validation: 'plain_text', label: localized('Branch'), help: localized('Choose branch'), options: [
      { value: 'one', label: localized('One') }, { value: 'two', label: localized('Two') },
    ] },
  ],
}

describe('manual payout form contract', () => {
  it('accepts localized, ordered, bounded configured fields', () => {
    const parsed = parseMethodPresentation(config, 'manual_payout')
    expect(parsed?.version).toBe(2)
    if (!parsed) throw new Error('Presentation not parsed.')
    expect(customerMethodPresentation(parsed, 'manual_payout', 'ar').displayName).toBe('بريد الجزائر')
    const third = customerMethodPresentation(parsed, 'manual_payout', 'fr').fields[2]
    expect('options' in third ? third.options?.[0].label : null).toBe('One')
  })

  it('rejects duplicate, reserved, missing or unsafe fields', () => {
    expect(parseMethodPresentation({ ...config, fields: [] }, 'manual_payout')).toBeNull()
    expect(parseMethodPresentation({ ...config, fields: [config.fields[0], config.fields[0]] }, 'manual_payout')).toBeNull()
    expect(parseMethodPresentation({ ...config, fields: [{ ...config.fields[0], key: 'metadata' }] }, 'manual_payout')).toBeNull()
    expect(parseMethodPresentation({ ...config, fields: [{ ...config.fields[0], label: { ...config.fields[0].label, ar: '<script>' } }] }, 'manual_payout')).toBeNull()
  })

  it('normalizes accepted values, omits empty optional fields, rejects injection', () => {
    const parsed = parseMethodPresentation(config, 'manual_payout')
    if (!parsed) throw new Error('Presentation not parsed.')
    expect(normalizeManualDestination(parsed, { accountName: ' Name ', accountNumber: '001234', branch: '' }))
      .toEqual({ accountName: 'Name', accountNumber: '001234' })
    expect(() => normalizeManualDestination(parsed, { accountName: 'Name' })).toThrow()
    expect(() => normalizeManualDestination(parsed, { accountName: 'Name', accountNumber: '001234', extra: 'x' })).toThrow()
    expect(() => normalizeManualDestination(parsed, { accountName: 'Name', accountNumber: '001234', branch: 'three' })).toThrow()
  })
})
