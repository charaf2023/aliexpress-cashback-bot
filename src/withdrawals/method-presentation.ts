import type { CustomerLocale } from '../i18n/customer'

export type SupportedProcessor = 'usdt_wallet' | 'mobile_topup' | 'manual_payout'
export type FixedProcessor = Exclude<SupportedProcessor, 'manual_payout'>
export type LocalizedMethodText = Record<CustomerLocale, string>
export type ProcessorFieldKey = 'walletNetwork' | 'walletAddress' | 'phoneNumber' | 'mobileOperator'

export interface MethodFieldPresentation {
  key: ProcessorFieldKey
  order: number
  label: LocalizedMethodText
  help: LocalizedMethodText
}

export interface MethodPresentation {
  version: 1
  name: LocalizedMethodText
  instructions: LocalizedMethodText
  fields: MethodFieldPresentation[]
}

export type ManualFieldType = 'text' | 'number' | 'phone' | 'select'
export type ManualValidation = 'plain_text' | 'numeric' | 'phone' | 'account_identifier'
export interface ManualFieldOption {
  value: string
  label: LocalizedMethodText
}
export interface ManualMethodField {
  key: string
  order: number
  required: boolean
  type: ManualFieldType
  validation: ManualValidation
  label: LocalizedMethodText
  help: LocalizedMethodText
  options?: ManualFieldOption[]
}
export interface ManualMethodPresentation {
  version: 2
  name: LocalizedMethodText
  instructions: LocalizedMethodText
  fields: ManualMethodField[]
}
export type WithdrawalMethodPresentation = MethodPresentation | ManualMethodPresentation

export function emptyManualMethodPresentation(): ManualMethodPresentation {
  return {
    version: 2,
    name: { ar: '', en: '', fr: '' },
    instructions: { ar: '', en: '', fr: '' },
    fields: [],
  }
}

const MANUAL_KEY = /^[a-z][A-Za-z0-9]{1,31}$/
const RESERVED_MANUAL_KEYS = new Set(['id', 'methodId', 'processor', 'amountUsd', 'currency', 'metadata', '__proto__', 'constructor'])
const MANUAL_TYPES = new Set<ManualFieldType>(['text', 'number', 'phone', 'select'])
const MANUAL_VALIDATIONS = new Set<ManualValidation>(['plain_text', 'numeric', 'phone', 'account_identifier'])

export function parseManualMethodPresentation(value: unknown): ManualMethodPresentation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (!keysExactly(row, ['version', 'name', 'instructions', 'fields']) || row.version !== 2
    || !localized(row.name, 80) || !localized(row.instructions, 500)
    || !Array.isArray(row.fields) || row.fields.length < 1 || row.fields.length > 8) return null
  const keys = new Set<string>()
  const orders = new Set<number>()
  const fields: ManualMethodField[] = []
  for (const item of row.fields) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const field = item as Record<string, unknown>
    const isSelect = field.type === 'select'
    if (!keysExactly(field, isSelect
      ? ['key', 'order', 'required', 'type', 'validation', 'label', 'help', 'options']
      : ['key', 'order', 'required', 'type', 'validation', 'label', 'help'])
      || typeof field.key !== 'string' || !MANUAL_KEY.test(field.key) || RESERVED_MANUAL_KEYS.has(field.key)
      || keys.has(field.key) || !Number.isSafeInteger(field.order) || (field.order as number) < 0
      || (field.order as number) > 100 || orders.has(field.order as number)
      || typeof field.required !== 'boolean'
      || !MANUAL_TYPES.has(field.type as ManualFieldType)
      || !MANUAL_VALIDATIONS.has(field.validation as ManualValidation)
      || !localized(field.label, 80) || !localized(field.help, 256)) return null
    if (field.type === 'number' && field.validation !== 'numeric'
      || field.type === 'phone' && field.validation !== 'phone'
      || field.type === 'select' && field.validation !== 'plain_text') return null
    if (isSelect) {
      if (!Array.isArray(field.options) || field.options.length < 2 || field.options.length > 20) return null
      const values = new Set<string>()
      for (const option of field.options) {
        if (!option || typeof option !== 'object' || Array.isArray(option)) return null
        const opt = option as Record<string, unknown>
        if (!keysExactly(opt, ['value', 'label']) || typeof opt.value !== 'string'
          || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(opt.value) || values.has(opt.value)
          || !localized(opt.label, 80)) return null
        values.add(opt.value)
      }
    }
    keys.add(field.key)
    orders.add(field.order as number)
    fields.push(field as unknown as ManualMethodField)
  }
  if (!fields.some(field => field.required)) return null
  return { version: 2, name: row.name, instructions: row.instructions, fields }
}

/** Only accepted customer values are returned; unknown keys and metadata are rejected. */
export function normalizeManualDestination(
  presentation: ManualMethodPresentation,
  value: unknown,
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid payout destination.')
  const input = value as Record<string, unknown>
  const allowed = new Set(presentation.fields.map(field => field.key))
  if (Object.keys(input).some(key => !allowed.has(key))) throw new Error('Unknown payout destination field.')
  const result: Record<string, string> = Object.create(null)
  for (const field of presentation.fields) {
    const raw = input[field.key]
    if (raw === undefined || raw === '') {
      if (field.required) throw new Error(`${field.key} is required.`)
      continue
    }
    if (typeof raw !== 'string') throw new Error(`${field.key} is invalid.`)
    const text = raw.trim()
    if (!text) {
      if (field.required) throw new Error(`${field.key} is required.`)
      continue
    }
    result[field.key] = normalizeManualFieldAnswer(field, text) as string
  }
  return result
}

export function normalizeManualFieldAnswer(field: ManualMethodField, raw: string): string | null {
  const text = raw.trim()
  if (!text && !field.required) return null
  if (!text || text.length > 256 || /[\u0000-\u001f\u007f<>]/.test(text)
    || field.type === 'select' && !field.options?.some(option => option.value === text)
    || field.validation === 'numeric' && !/^[0-9]{1,64}(?:\.[0-9]{1,12})?$/.test(text)
    || field.validation === 'phone' && (!/^\+?[0-9 ()-]{6,32}$/.test(text) || (text.match(/[0-9]/g) ?? []).length < 6)
    || field.validation === 'account_identifier' && !/^[A-Za-z0-9][A-Za-z0-9 ._/-]{1,127}$/.test(text)) {
    throw new Error(`${field.key} is invalid.`)
  }
  return text
}

export const PROCESSOR_FIELDS = {
  usdt_wallet: [
    { key: 'walletNetwork', inputType: 'text', maxLength: 64 },
    { key: 'walletAddress', inputType: 'text', maxLength: 256 },
  ],
  mobile_topup: [
    { key: 'phoneNumber', inputType: 'tel', maxLength: 32 },
    { key: 'mobileOperator', inputType: 'text', maxLength: 100 },
  ],
} as const satisfies Record<FixedProcessor, readonly { key: ProcessorFieldKey; inputType: 'text' | 'tel'; maxLength: number }[]>

export function defaultMethodPresentation(processor: FixedProcessor, englishName: string, englishInstructions: string): MethodPresentation {
  const usdt = processor === 'usdt_wallet'
  return {
    version: 1,
    name: { ar: usdt ? 'محفظة USDT' : 'تعبئة الهاتف', en: englishName,
      fr: usdt ? 'Portefeuille USDT' : 'Recharge mobile' },
    instructions: { ar: usdt ? 'أدخل شبكة المحفظة وعنوانها لاستلام السحب.' : 'أدخل رقم الهاتف واسم المتعامل لاستلام التعبئة.',
      en: englishInstructions, fr: usdt ? 'Indiquez le réseau et l’adresse de votre portefeuille.' : 'Indiquez le numéro de téléphone et l’opérateur.' },
    fields: usdt ? [
      { key: 'walletNetwork', order: 10, label: { ar: 'شبكة المحفظة', en: 'Wallet network', fr: 'Réseau du portefeuille' },
        help: { ar: 'مثل TRC20 أو BEP20 أو ERC20', en: 'For example, TRC20, BEP20, or ERC20', fr: 'Par exemple TRC20, BEP20 ou ERC20' } },
      { key: 'walletAddress', order: 20, label: { ar: 'عنوان المحفظة', en: 'Wallet address', fr: 'Adresse du portefeuille' },
        help: { ar: 'أدخل عنوان محفظة USDT دون مسافات', en: 'Enter the USDT wallet address without spaces', fr: 'Saisissez l’adresse USDT sans espaces' } },
    ] : [
      { key: 'phoneNumber', order: 10, label: { ar: 'رقم الهاتف', en: 'Phone number', fr: 'Numéro de téléphone' },
        help: { ar: 'أدخل رقم الهاتف المراد تعبئته', en: 'Enter the phone number to top up', fr: 'Saisissez le numéro à recharger' } },
      { key: 'mobileOperator', order: 20, label: { ar: 'المتعامل', en: 'Mobile operator', fr: 'Opérateur mobile' },
        help: { ar: 'أدخل اسم متعامل الهاتف', en: 'Enter the mobile operator', fr: 'Saisissez le nom de l’opérateur' } },
    ],
  }
}

const keysExactly = (value: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(value).length === expected.length && Object.keys(value).every(key => expected.includes(key))

function localized(value: unknown, maxLength: number): value is LocalizedMethodText {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return keysExactly(row, ['ar', 'en', 'fr']) && ['ar', 'en', 'fr'].every(locale => {
    const text = row[locale]
    return typeof text === 'string' && text.trim().length > 0 && text.length <= maxLength
      && !/[\u0000-\u001f\u007f<>]/.test(text)
  })
}

/** Presentation is configurable; the processor's exact keys and required state are not. */
export function parseMethodPresentation(value: unknown, processor: FixedProcessor): MethodPresentation | null
export function parseMethodPresentation(value: unknown, processor: 'manual_payout'): ManualMethodPresentation | null
export function parseMethodPresentation(value: unknown, processor: string): WithdrawalMethodPresentation | null
export function parseMethodPresentation(value: unknown, processor: string): WithdrawalMethodPresentation | null {
  if (processor === 'manual_payout') return parseManualMethodPresentation(value)
  if (processor !== 'usdt_wallet' && processor !== 'mobile_topup') return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (!keysExactly(row, ['version', 'name', 'instructions', 'fields']) || row.version !== 1
    || !localized(row.name, 80) || !localized(row.instructions, 500)
    || !Array.isArray(row.fields) || row.fields.length !== 2) return null
  const requiredKeys = PROCESSOR_FIELDS[processor].map(field => field.key)
  const orders = new Set<number>()
  const fields: MethodFieldPresentation[] = []
  for (const item of row.fields) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const field = item as Record<string, unknown>
    if (!keysExactly(field, ['key', 'order', 'label', 'help'])
      || typeof field.key !== 'string' || !requiredKeys.includes(field.key as never)
      || !Number.isSafeInteger(field.order) || (field.order as number) < 0 || (field.order as number) > 100
      || orders.has(field.order as number) || !localized(field.label, 80) || !localized(field.help, 256)) return null
    orders.add(field.order as number)
    fields.push(field as unknown as MethodFieldPresentation)
  }
  if (new Set(fields.map(field => field.key)).size !== requiredKeys.length) return null
  return { version: 1, name: row.name, instructions: row.instructions, fields }
}

export function customerMethodPresentation(value: WithdrawalMethodPresentation, processor: SupportedProcessor, locale: CustomerLocale) {
  if (processor === 'manual_payout') {
    if (value.version !== 2) throw new Error('Invalid manual payout presentation.')
    return {
      displayName: value.name[locale], customerInstructions: value.instructions[locale],
      fields: value.fields.map(field => ({
        key: field.key, label: field.label[locale], help: field.help[locale], order: field.order,
        required: field.required, inputType: field.type === 'phone' ? 'tel' : field.type,
        maxLength: 256, options: field.options?.map(option => ({ value: option.value, label: option.label[locale] })),
      })).sort((a, b) => a.order - b.order),
    }
  }
  if (value.version !== 1) throw new Error('Invalid fixed payout presentation.')
  return {
    displayName: value.name[locale],
    customerInstructions: value.instructions[locale],
    fields: value.fields.map(field => {
      const contract = PROCESSOR_FIELDS[processor].find(item => item.key === field.key)!
      return { key: field.key, label: field.label[locale], help: field.help[locale],
        order: field.order, required: true as const, inputType: contract.inputType, maxLength: contract.maxLength }
    }).sort((a, b) => a.order - b.order),
  }
}
