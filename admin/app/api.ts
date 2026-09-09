export class AdminApiError extends Error {
  constructor(readonly status: number) {
    super(status === 403 ? 'Authentication required.' : 'Admin API unavailable.')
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
