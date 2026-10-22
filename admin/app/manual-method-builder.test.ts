import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeManualFieldType } from './ManualMethodBuilder'
import { adminPost } from './api'
import { parseMethodPresentation, type ManualMethodPresentation } from '../../src/withdrawals/method-presentation'

const copy = { ar: 'بيانات الحساب', en: 'Account details', fr: 'Coordonnées du compte' }
const presentation = (): ManualMethodPresentation => ({
  version: 2, name: copy, instructions: copy,
  fields: [{ key: 'rip', order: 10, required: true, type: 'text', validation: 'plain_text', label: copy, help: copy }],
})

describe('manual payout builder field type transitions', () => {
  it('keeps a DZD-style required text field valid after type changes', () => {
    const form = presentation()
    expect(parseMethodPresentation(form, 'manual_payout')).not.toBeNull()
    expect(parseMethodPresentation({ ...form, fields: [{ ...form.fields[0]!, options: undefined }] }, 'manual_payout')).toBeNull()
    form.fields[0] = changeManualFieldType(form.fields[0]!, 'number')
    expect(parseMethodPresentation(form, 'manual_payout')).not.toBeNull()
    form.fields[0] = changeManualFieldType(form.fields[0]!, 'text')
    expect(Object.hasOwn(form.fields[0]!, 'options')).toBe(false)
    expect(parseMethodPresentation(form, 'manual_payout')).not.toBeNull()
  })

  it('removes select-only options when returning to a non-select type', () => {
    const form = presentation()
    form.fields[0] = changeManualFieldType(form.fields[0]!, 'select')
    expect(form.fields[0]!.options).toHaveLength(2)
    form.fields[0] = changeManualFieldType(form.fields[0]!, 'phone')
    expect(Object.hasOwn(form.fields[0]!, 'options')).toBe(false)
    expect(parseMethodPresentation(form, 'manual_payout')).not.toBeNull()
  })
})

afterEach(() => vi.unstubAllGlobals())

it('shows the Admin API’s actionable manual-form rejection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    error: 'INVALID_METHOD_PRESENTATION', detail: 'Configure at least one required customer destination field.',
  }), { status: 422, headers: { 'Content-Type': 'application/json' } })))
  await expect(adminPost('/api/admin/actions/withdrawal-methods/4/enable', {}, 'test-csrf'))
    .rejects.toThrow('Configure at least one required customer destination field.')
})
