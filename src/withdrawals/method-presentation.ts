import type { CustomerLocale } from '../i18n/customer'

export type SupportedProcessor = 'usdt_wallet' | 'mobile_topup'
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

export const PROCESSOR_FIELDS = {
  usdt_wallet: [
    { key: 'walletNetwork', inputType: 'text', maxLength: 64 },
    { key: 'walletAddress', inputType: 'text', maxLength: 256 },
  ],
  mobile_topup: [
    { key: 'phoneNumber', inputType: 'tel', maxLength: 32 },
    { key: 'mobileOperator', inputType: 'text', maxLength: 100 },
  ],
} as const satisfies Record<SupportedProcessor, readonly { key: ProcessorFieldKey; inputType: 'text' | 'tel'; maxLength: number }[]>

export function defaultMethodPresentation(processor: SupportedProcessor, englishName: string, englishInstructions: string): MethodPresentation {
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
export function parseMethodPresentation(value: unknown, processor: string): MethodPresentation | null {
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

export function customerMethodPresentation(value: MethodPresentation, processor: SupportedProcessor, locale: CustomerLocale) {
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
