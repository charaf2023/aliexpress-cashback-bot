export class AdminApiError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(
      code === 'recent_auth_required'
        ? 'A fresh Cloudflare Access login is required before revealing a payout destination.'
        : status === 403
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
  if (!response.ok) {
    let code: string | undefined
    try {
      const value = await response.json() as { error?: unknown }
      if (typeof value.error === 'string') code = value.error
    } catch {
      // Error responses are deliberately reduced to status/code only.
    }
    throw new AdminApiError(response.status, code)
  }
  return response.json() as Promise<T>
}

export async function adminSensitivePost<T>(
  path: string,
  body: unknown,
  csrfToken: string,
): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    let code: string | undefined
    try {
      const value = await response.json() as { error?: unknown }
      if (typeof value.error === 'string') code = value.error
    } catch {
      // Never retain an arbitrary sensitive-route error response.
    }
    throw new AdminApiError(response.status, code)
  }
  return response.json() as Promise<T>
}
