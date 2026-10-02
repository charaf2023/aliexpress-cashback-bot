export const ANALYTICS_PRESETS = ['today','7d','30d','this_month','last_month','this_year','all_time','custom'] as const
export const ANALYTICS_GRANULARITIES = ['day','week','month'] as const
export type AnalyticsPreset = typeof ANALYTICS_PRESETS[number]
export type AnalyticsGranularity = typeof ANALYTICS_GRANULARITIES[number]

export interface AnalyticsPeriod {
  preset: AnalyticsPreset
  start: string
  end: string
  previousStart: string | null
  previousEnd: string | null
  granularity: AnalyticsGranularity
  timezone: 'UTC'
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY = 86_400_000

function utcDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
}

function addDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * DAY)
}

function date(value: Date): string {
  return value.toISOString()
}

function parseDate(value: string | null): Date | null {
  if (!value || !DATE.test(value)) return null
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? parsed : null
}

function automaticGranularity(start: Date, end: Date): AnalyticsGranularity {
  const days = Math.ceil((end.getTime() - start.getTime()) / DAY)
  return days <= 45 ? 'day' : days <= 400 ? 'week' : 'month'
}

export function parseAnalyticsPeriod(url: URL, now = new Date()): AnalyticsPeriod | null {
  const rawPreset = url.searchParams.get('preset') ?? '30d'
  if (!(ANALYTICS_PRESETS as readonly string[]).includes(rawPreset)) return null
  const preset = rawPreset as AnalyticsPreset
  const today = utcDay(now)
  let start: Date
  let end: Date
  let previousStart: Date | null
  let previousEnd: Date | null

  if (preset === 'today') {
    start = today; end = addDays(today, 1); previousStart = addDays(today, -1); previousEnd = today
  } else if (preset === '7d' || preset === '30d') {
    const days = preset === '7d' ? 7 : 30
    end = addDays(today, 1); start = addDays(end, -days); previousEnd = start; previousStart = addDays(start, -days)
  } else if (preset === 'this_month') {
    start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1))
    previousStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))
    previousEnd = start
  } else if (preset === 'last_month') {
    end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))
    previousEnd = start
    previousStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 1))
  } else if (preset === 'this_year') {
    start = new Date(Date.UTC(today.getUTCFullYear(), 0, 1))
    end = new Date(Date.UTC(today.getUTCFullYear() + 1, 0, 1))
    previousStart = new Date(Date.UTC(today.getUTCFullYear() - 1, 0, 1))
    previousEnd = start
  } else if (preset === 'all_time') {
    start = new Date('1970-01-01T00:00:00.000Z'); end = addDays(today, 1); previousStart = null; previousEnd = null
  } else {
    const customStart = parseDate(url.searchParams.get('start'))
    const customEnd = parseDate(url.searchParams.get('end'))
    if (!customStart || !customEnd || customEnd <= customStart) return null
    const duration = customEnd.getTime() - customStart.getTime()
    if (duration > DAY * 36_600) return null
    start = customStart; end = customEnd; previousEnd = start; previousStart = new Date(start.getTime() - duration)
  }
  const requestedGranularity = url.searchParams.get('granularity')
  if (requestedGranularity && !(ANALYTICS_GRANULARITIES as readonly string[]).includes(requestedGranularity)) return null
  const granularity = requestedGranularity as AnalyticsGranularity | null ?? automaticGranularity(start, end)
  return {
    preset, start: date(start), end: date(end),
    previousStart: previousStart ? date(previousStart) : null,
    previousEnd: previousEnd ? date(previousEnd) : null,
    granularity, timezone: 'UTC',
  }
}
