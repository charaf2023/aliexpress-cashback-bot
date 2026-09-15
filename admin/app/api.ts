export class AdminApiError extends Error {
  constructor(readonly status: number) {
    super(
      status === 403
        ? 'Authentication required.'
        : status === 404
          ? 'The requested admin record was not found.'
          : status === 400
            ? 'The admin request was invalid.'
            : status === 409
              ? 'The record no longer meets the action preconditions. Current status will be reloaded.'
            : status === 503
              ? 'The admin API is temporarily unavailable.'
              : 'The admin API returned an unexpected error.',
    )
  }
}

export async function adminGet<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new AdminApiError(response.status)
  return response.json() as Promise<T>
}

export interface PageResult<T> {
  items: T[]
  page: number
  limit: number
  total: number
}

export async function adminPost<T>(path: string, body: unknown, csrfToken: string): Promise<T> {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body) })
  if (!response.ok) throw new AdminApiError(response.status)
  return response.json() as Promise<T>
}
