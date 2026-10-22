import { describe, expect, it } from 'vitest'
import { parseMethodConfigurationBody } from './payment-method-actions'
import { parseManualMethodPresentation } from '../../src/withdrawals/method-presentation'

const localized = (text: string) => ({ ar: text, en: text, fr: text })
const manual = {
  idempotencyKey: 'manual-method-key-000001', reason: 'Add a manually processed payout',
  code: 'manual_postal', displayName: 'Postal payout', payoutCurrency: 'DZD',
  displayOrder: 30, minimumAllocationUsd: '5.00', maximumAllocationUsd: null,
  destinationType: 'manual_payout', customerInstructions: 'Enter destination details.',
  adminInstructions: 'Complete the transfer externally and record evidence.',
}
const form = {
  version: 2, name: localized('Postal payout'), instructions: localized('Enter destination details.'),
  fields: [{ key: 'accountName', order: 10, required: true, type: 'text', validation: 'plain_text',
    label: localized('Name'), help: localized('Full name') }],
}

describe('manual payout method builder validation', () => {
  it('accepts DZD and USD and rejects unsupported currencies and invalid limits', () => {
    expect(parseMethodConfigurationBody(manual)?.config.payoutCurrency).toBe('DZD')
    expect(parseMethodConfigurationBody({ ...manual, payoutCurrency: 'USD' })?.config.payoutCurrency).toBe('USD')
    expect(parseMethodConfigurationBody({ ...manual, payoutCurrency: 'EUR' })).toBeNull()
    expect(parseMethodConfigurationBody({ ...manual, maximumAllocationUsd: '4.00' })).toBeNull()
  })

  it('requires complete localized fields with unique keys and a required destination', () => {
    expect(parseManualMethodPresentation(form)?.fields).toHaveLength(1)
    expect(parseManualMethodPresentation({ ...form, fields: [] })).toBeNull()
    expect(parseManualMethodPresentation({ ...form, fields: [form.fields[0], form.fields[0]] })).toBeNull()
    expect(parseManualMethodPresentation({ ...form, fields: [{ ...form.fields[0], required: false }] })).toBeNull()
    expect(parseManualMethodPresentation({ ...form, name: { ...form.name, ar: '' } })).toBeNull()
  })
})
