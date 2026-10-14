export const ACQUISITION_SOURCES = [
  'google', 'tiktok', 'facebook', 'instagram', 'telegram', 'direct', 'other',
] as const
export const ACQUISITION_MEDIA = [
  'organic', 'social', 'paid_social', 'cpc', 'telegram', 'referral', 'direct', 'other',
] as const

export type AcquisitionSource = typeof ACQUISITION_SOURCES[number]
export type AcquisitionMedium = typeof ACQUISITION_MEDIA[number]
export type AcquisitionChannel = 'web' | 'telegram'

const SOURCE_SET = new Set<string>(ACQUISITION_SOURCES)
const MEDIUM_SET = new Set<string>(ACQUISITION_MEDIA)
const TAXONOMY_TOKEN = /^[a-z][a-z0-9_]{0,31}$/u
const OPTIONAL_SLUG = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/u
const TELEGRAM_CAMPAIGN = /^[a-z0-9_]{1,32}$/u
const TELEGRAM_WIRE_PAYLOAD = /^[A-Za-z0-9_-]{1,64}$/u

export type NormalizedAcquisitionTouch = {
  entryChannel: AcquisitionChannel
  source: AcquisitionSource
  medium: AcquisitionMedium
  campaign: string | null
  content: string | null
  term: string | null
  landingPath: string | null
  referrerHostname: string | null
}

function normalizeTaxonomy(
  value: string | null | undefined,
  allowed: ReadonlySet<string>,
): string | null {
  if (value === null || value === undefined || value === '') return null
  const normalized = value.toLowerCase()
  if (normalized !== value.trim().toLowerCase() || !TAXONOMY_TOKEN.test(normalized)) return null
  return allowed.has(normalized) ? normalized : 'other'
}

export function normalizeSource(value: string | null | undefined): AcquisitionSource | null {
  return normalizeTaxonomy(value, SOURCE_SET) as AcquisitionSource | null
}

export function normalizeMedium(value: string | null | undefined): AcquisitionMedium | null {
  return normalizeTaxonomy(value, MEDIUM_SET) as AcquisitionMedium | null
}

export function normalizeCampaignValue(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  const normalized = value.trim().toLowerCase()
  if (normalized.length > 64 || normalized !== value.toLowerCase()
    || !OPTIONAL_SLUG.test(normalized) || /(?:https?:|www\.|<|>)/u.test(normalized)) return null
  return normalized
}

export function normalizeLandingPath(value: string | null | undefined): string | null {
  if (!value || value.length > 160 || !value.startsWith('/') || value.startsWith('//')
    || value.includes('?') || value.includes('#') || value.includes('\\')
    || /[\u0000-\u001f\u007f]/u.test(value)) return null
  try {
    const parsed = new URL(value, 'https://cashly.invalid')
    return parsed.origin === 'https://cashly.invalid' && parsed.pathname === value ? parsed.pathname : null
  } catch {
    return null
  }
}

export function normalizeReferrerHostname(
  value: string | null | undefined,
  currentHostname?: string,
): string | null {
  if (!value || value.length > 2048) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/u, '')
    if (!hostname || hostname.length > 253 || hostname === currentHostname?.toLowerCase()) return null
    return hostname
  } catch {
    return null
  }
}

function inferredReferrer(hostname: string | null): Pick<NormalizedAcquisitionTouch, 'source' | 'medium'> {
  if (!hostname) return { source: 'direct', medium: 'direct' }
  if (hostname === 'google.com' || hostname.endsWith('.google.com')) return { source: 'google', medium: 'organic' }
  if (hostname === 'tiktok.com' || hostname.endsWith('.tiktok.com')) return { source: 'tiktok', medium: 'social' }
  if (hostname === 'facebook.com' || hostname.endsWith('.facebook.com')) return { source: 'facebook', medium: 'social' }
  if (hostname === 'instagram.com' || hostname.endsWith('.instagram.com')) return { source: 'instagram', medium: 'social' }
  if (hostname === 't.me' || hostname === 'telegram.me') return { source: 'telegram', medium: 'telegram' }
  return { source: 'other', medium: 'referral' }
}

export function normalizeWebAcquisition(requestUrl: string, referer: string | null): NormalizedAcquisitionTouch {
  const url = new URL(requestUrl)
  const referrerHostname = normalizeReferrerHostname(referer, url.hostname)
  const inferred = inferredReferrer(referrerHostname)
  const source = normalizeSource(url.searchParams.get('utm_source')) ?? inferred.source
  const medium = normalizeMedium(url.searchParams.get('utm_medium'))
    ?? (url.searchParams.has('utm_source') ? 'other' : inferred.medium)
  return {
    entryChannel: 'web',
    source,
    medium,
    campaign: normalizeCampaignValue(url.searchParams.get('utm_campaign')),
    content: normalizeCampaignValue(url.searchParams.get('utm_content')),
    term: normalizeCampaignValue(url.searchParams.get('utm_term')),
    landingPath: normalizeLandingPath(url.pathname),
    referrerHostname,
  }
}

export function parseTelegramAcquisitionPayload(payload: string | null | undefined): NormalizedAcquisitionTouch | null {
  if (!payload || !TELEGRAM_WIRE_PAYLOAD.test(payload) || payload !== payload.toLowerCase()) return null
  const parts = payload.split('-')
  if (parts.length !== 4 || parts[0] !== 'a1') return null
  const source = normalizeSource(parts[1])
  const medium = normalizeMedium(parts[2])
  const campaign = parts[3]
  if (!source || source === 'other' || !medium || medium === 'other'
    || campaign.length > 32 || !TELEGRAM_CAMPAIGN.test(campaign)) return null
  return {
    entryChannel: 'telegram', source, medium, campaign,
    content: null, term: null, landingPath: null, referrerHostname: null,
  }
}

export function isMeaningfulTouch(touch: NormalizedAcquisitionTouch): boolean {
  return touch.campaign !== null || touch.referrerHostname !== null
    || !['direct', 'other'].includes(touch.source)
}
