export class AdminApiError extends Error {
  constructor(readonly status: number, readonly code?: string, readonly details?: unknown, safeMessage?: string) {
    super(
      (code?.startsWith('featured_promo_') || code?.startsWith('MAIN_RPC_') || code?.startsWith('PROVIDER_') || code?.startsWith('ALIEXPRESS_') || code === 'NETWORK_ERROR') && safeMessage
        ? safeMessage
        :
      code === 'feature_temporarily_unavailable'
          ? 'This operation is temporarily disabled in System Controls.'
        : code === 'NO_PAYOUT_PROCESSOR_CONFIGURED'
          ? 'No payout processor is configured for this destination type. This draft cannot be enabled.'
        : code === 'INVALID_METHOD_PRESENTATION'
          ? safeMessage ?? 'Configure AR, EN and FR method copy and all required destination fields before enabling.'
        : code === 'UNSUPPORTED_MANUAL_PAYOUT_CURRENCY'
          ? 'Manual payouts support USD or DZD only.'
        : status === 401
          ? 'Authentication required. Sign in through Cloudflare Access and try again.'
          : status === 403
            ? 'You are signed in but do not have permission to view or perform this action.'
            : status === 404
          ? 'The requested admin record was not found.'
          : status === 400
            ? 'The admin request was invalid.'
            : status === 422
              ? 'The admin request could not be validated.'
            : code === 'featured_promo_fetch_failed'
              ? 'AliExpress product fetch failed. No campaign content was changed.'
            : status === 409
              ? 'The record no longer meets the action preconditions. Current status will be reloaded.'
            : code === 'publication_blocked'
              ? 'Campaign publication is blocked. Review the readiness issues below.'
            : status === 503
              ? 'The admin API is temporarily unavailable.'
              : 'The admin API returned an unexpected error.',
    )
  }
}

export async function adminGet<T>(path: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
  } catch {
    throw new AdminApiError(503, 'api_unreachable')
  }
  if (response.redirected) {
    try {
      if (new URL(response.url).hostname.endsWith('.cloudflareaccess.com')) {
        throw new AdminApiError(401, 'unauthenticated')
      }
    } catch (error) {
      if (error instanceof AdminApiError) throw error
    }
  }
  if (!response.ok) {
    let code: string | undefined
    let details: unknown
    try {
      const value = await response.json() as { error?: unknown; blockers?: unknown }
      if (typeof value.error === 'string') code = value.error
      if (Array.isArray(value.blockers)) details = value.blockers
    } catch {
      // Response bodies may contain HTML or arbitrary backend details.
    }
    throw new AdminApiError(response.status, code, details)
  }
  try {
    return await response.json() as T
  } catch {
    throw new AdminApiError(503, 'invalid_response')
  }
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
    let details: unknown
    let safeMessage: string | undefined
    try {
      const value = await response.json() as { error?: unknown; message?: unknown; detail?: unknown; blockers?: unknown }
      if (typeof value.error === 'string') code = value.error
      const errorCode = value.error && typeof value.error === 'object' && !Array.isArray(value.error)
        ? (value.error as { code?: unknown }).code : undefined
      const errorMessage = value.error && typeof value.error === 'object' && !Array.isArray(value.error)
        ? (value.error as { message?: unknown }).message : value.message
      if (typeof errorCode === 'string') code = errorCode
      if (typeof value.blockers === 'undefined' && Array.isArray((value.error as { blockers?: unknown } | undefined)?.blockers)) details = (value.error as { blockers: unknown }).blockers
      if (Array.isArray(value.blockers)) details = value.blockers
      if (typeof errorMessage === 'string' || code === 'INVALID_METHOD_PRESENTATION' && typeof value.detail === 'string') {
        const message = typeof errorMessage === 'string' ? errorMessage : value.detail as string
        const correlationId = value.error && typeof value.error === 'object' && !Array.isArray(value.error)
          ? (value.error as { correlationId?: unknown }).correlationId : undefined
        safeMessage = typeof correlationId === 'string' && /^[0-9a-f-]{36}$/i.test(correlationId)
          ? `${message} (Reference ID: ${correlationId})` : message
      }
    } catch {
      // Error responses are deliberately reduced to status/code only.
    }
    throw new AdminApiError(response.status, code, details, safeMessage)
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
