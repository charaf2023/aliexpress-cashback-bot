import type { CustomerLocale } from '../i18n/customer'

export const DEFAULT_DESTINATION_COUNTRY_CODE = 'DZ' as const

export type DestinationCountry = {
  code: string
  names: Record<CustomerLocale, string>
  enabled: boolean
  providerVerified: boolean
  group: 'arab' | 'europe'
}

const country = (
  code: string,
  ar: string,
  en: string,
  fr: string,
  group: DestinationCountry['group'],
  providerVerified = false,
): DestinationCountry => ({ code, names: { ar, en, fr }, enabled: true, providerVerified, group })

// Every launch-catalog entry below has completed the country-aware provider
// query, product-detail, and affiliate-link verification path. New catalog
// entries remain unavailable by default until the same verification is done.
export const DESTINATION_COUNTRIES: readonly DestinationCountry[] = [
  country('DZ', 'الجزائر', 'Algeria', 'Algérie', 'arab', true),
  country('BH', 'البحرين', 'Bahrain', 'Bahreïn', 'arab', true),
  country('KM', 'جزر القمر', 'Comoros', 'Comores', 'arab', true),
  country('DJ', 'جيبوتي', 'Djibouti', 'Djibouti', 'arab', true),
  country('EG', 'مصر', 'Egypt', 'Égypte', 'arab', true),
  country('IQ', 'العراق', 'Iraq', 'Irak', 'arab', true),
  country('JO', 'الأردن', 'Jordan', 'Jordanie', 'arab', true),
  country('KW', 'الكويت', 'Kuwait', 'Koweït', 'arab', true),
  country('LB', 'لبنان', 'Lebanon', 'Liban', 'arab', true),
  country('LY', 'ليبيا', 'Libya', 'Libye', 'arab', true),
  country('MR', 'موريتانيا', 'Mauritania', 'Mauritanie', 'arab', true),
  country('MA', 'المغرب', 'Morocco', 'Maroc', 'arab', true),
  country('OM', 'عُمان', 'Oman', 'Oman', 'arab', true),
  country('PS', 'فلسطين', 'Palestine', 'Palestine', 'arab', true),
  country('QA', 'قطر', 'Qatar', 'Qatar', 'arab', true),
  country('SA', 'السعودية', 'Saudi Arabia', 'Arabie saoudite', 'arab', true),
  country('SO', 'الصومال', 'Somalia', 'Somalie', 'arab', true),
  country('SD', 'السودان', 'Sudan', 'Soudan', 'arab', true),
  country('SY', 'سوريا', 'Syria', 'Syrie', 'arab', true),
  country('TN', 'تونس', 'Tunisia', 'Tunisie', 'arab', true),
  country('AE', 'الإمارات العربية المتحدة', 'United Arab Emirates', 'Émirats arabes unis', 'arab', true),
  country('YE', 'اليمن', 'Yemen', 'Yémen', 'arab', true),
  country('FR', 'فرنسا', 'France', 'France', 'europe', true),
  country('DE', 'ألمانيا', 'Germany', 'Allemagne', 'europe', true),
  country('ES', 'إسبانيا', 'Spain', 'Espagne', 'europe', true),
  country('IT', 'إيطاليا', 'Italy', 'Italie', 'europe', true),
  country('PT', 'البرتغال', 'Portugal', 'Portugal', 'europe', true),
  country('BE', 'بلجيكا', 'Belgium', 'Belgique', 'europe', true),
  country('NL', 'هولندا', 'Netherlands', 'Pays-Bas', 'europe', true),
  country('PL', 'بولندا', 'Poland', 'Pologne', 'europe', true),
  country('AT', 'النمسا', 'Austria', 'Autriche', 'europe', true),
  country('CH', 'سويسرا', 'Switzerland', 'Suisse', 'europe', true),
  country('SE', 'السويد', 'Sweden', 'Suède', 'europe', true),
  country('NO', 'النرويج', 'Norway', 'Norvège', 'europe', true),
  country('DK', 'الدنمارك', 'Denmark', 'Danemark', 'europe', true),
  country('IE', 'أيرلندا', 'Ireland', 'Irlande', 'europe', true),
  country('GB', 'المملكة المتحدة', 'United Kingdom', 'Royaume-Uni', 'europe', true),
]

const byCode = new Map(DESTINATION_COUNTRIES.map((entry) => [entry.code, entry]))

export function normalizeDestinationCountryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return /^[A-Z]{2}$/.test(code) && byCode.has(code) ? code : null
}

export function getDestinationCountry(code: unknown): DestinationCountry | null {
  const normalized = normalizeDestinationCountryCode(code)
  return normalized ? byCode.get(normalized) ?? null : null
}

export function isEnabledDestinationCountry(code: unknown): boolean {
  return getDestinationCountry(code)?.enabled === true
}

export function isProviderSupportedDestinationCountry(code: unknown): boolean {
  const entry = getDestinationCountry(code)
  return entry?.enabled === true && entry.providerVerified === true
}

export function destinationCountryName(code: unknown, locale: CustomerLocale): string {
  return getDestinationCountry(code)?.names[locale] ?? String(code ?? '')
}

export function destinationCountryFlag(code: unknown): string {
  const normalized = normalizeDestinationCountryCode(code)
  return normalized
    ? String.fromCodePoint(...[...normalized].map((character) => 0x1f1e6 + character.charCodeAt(0) - 65))
    : '🌐'
}

export function providerSupportedCountryCodes(): string[] {
  return DESTINATION_COUNTRIES.filter((entry) => entry.enabled && entry.providerVerified).map((entry) => entry.code)
}
