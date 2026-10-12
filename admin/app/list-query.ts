export const ADMIN_PAGE_SIZE = 25
export const SEARCH_DEBOUNCE_MS = 300

export type ListQueryKey = 'page' | 'search' | 'status' | 'user' | 'retry' | 'manualRetry' | 'failureCategory' | 'stale' | 'acknowledgement' | 'from' | 'to' | 'providerStatus' | 'cashbackState' | 'fundingState' | 'withdrawalState' | 'syncAgeHours' | 'financiallyLocked' | 'needsReview' | 'reviewStatus' | 'conflictType' | 'detectionSource' | 'ageHours' | 'order' | 'currency' | 'createdFrom' | 'createdTo' | 'confirmedFrom' | 'confirmedTo' | 'readiness' | 'severity' | 'category' | 'resolutionKind' | 'entityType' | 'detectedHours'

export function readListPage(params: URLSearchParams): number {
  const raw = params.get('page')
  if (!raw || !/^[1-9]\d*$/.test(raw)) return 1
  const page = Number(raw)
  return Number.isSafeInteger(page) ? page : 1
}

export function updateListQuery(
  current: URLSearchParams,
  key: ListQueryKey,
  value: string,
): URLSearchParams {
  const next = new URLSearchParams(current)
  const normalized = value.trim()
  if (normalized) next.set(key, normalized)
  else next.delete(key)
  if (key !== 'page') next.delete('page')
  return next
}

export function buildAdminListPath(
  base: string,
  params: URLSearchParams,
  include: ReadonlyArray<Exclude<ListQueryKey, 'page'>>,
): string {
  const query = new URLSearchParams({
    page: String(readListPage(params)),
    limit: String(ADMIN_PAGE_SIZE),
  })
  for (const key of include) {
    const value = params.get(key)?.trim()
    if (value) query.set(key, value)
  }
  return `${base}?${query.toString()}`
}
