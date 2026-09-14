import {
  ADMIN_NOTIFICATION_ACKNOWLEDGEMENT_FILTERS,
  ADMIN_NOTIFICATION_FAILURE_FILTERS,
  ADMIN_NOTIFICATION_MANUAL_FILTERS,
  ADMIN_NOTIFICATION_RETRY_FILTERS,
  ADMIN_NOTIFICATION_STALE_FILTERS,
  ADMIN_NOTIFICATION_STATUSES,
  type NotificationPageInput,
} from './notification-operations-service'

function oneOf<T extends readonly string[]>(value: string | null, allowed: T): T[number] | undefined | null {
  if (!value) return undefined
  return allowed.includes(value) ? value as T[number] : null
}

function isoBoundary(value: string | null, endOfDay: boolean): string | undefined | null {
  if (!value) return undefined
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+01:00`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function parseNotificationPageInput(url: URL): NotificationPageInput | null {
  const pageText = url.searchParams.get('page') ?? '1'
  const limitText = url.searchParams.get('limit') ?? '25'
  if (!/^\d+$/.test(pageText) || !/^\d+$/.test(limitText)) return null
  const page = Number(pageText)
  const limit = Number(limitText)
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return null

  const search = url.searchParams.get('search')?.trim()
  if (search && (!/^[1-9]\d*$/.test(search) || !Number.isSafeInteger(Number(search)))) return null
  const status = oneOf(url.searchParams.get('status'), ADMIN_NOTIFICATION_STATUSES)
  const retry = oneOf(url.searchParams.get('retry'), ADMIN_NOTIFICATION_RETRY_FILTERS)
  const manualRetry = oneOf(url.searchParams.get('manualRetry'), ADMIN_NOTIFICATION_MANUAL_FILTERS)
  const failureCategory = oneOf(url.searchParams.get('failureCategory'), ADMIN_NOTIFICATION_FAILURE_FILTERS)
  const stale = oneOf(url.searchParams.get('stale'), ADMIN_NOTIFICATION_STALE_FILTERS)
  const acknowledgement = oneOf(url.searchParams.get('acknowledgement'), ADMIN_NOTIFICATION_ACKNOWLEDGEMENT_FILTERS)
  const from = isoBoundary(url.searchParams.get('from'), false)
  const to = isoBoundary(url.searchParams.get('to'), true)
  if ([status, retry, manualRetry, failureCategory, stale, acknowledgement, from, to].some((value) => value === null)) return null
  if (from && to && from > to) return null

  return {
    page,
    limit,
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(retry ? { retry } : {}),
    ...(manualRetry ? { manualRetry } : {}),
    ...(failureCategory ? { failureCategory } : {}),
    ...(stale ? { stale } : {}),
    ...(acknowledgement ? { acknowledgement } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  }
}
