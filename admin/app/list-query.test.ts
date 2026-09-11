import { describe, expect, it } from 'vitest'
import {
  SEARCH_DEBOUNCE_MS,
  buildAdminListPath,
  readListPage,
  updateListQuery,
} from './list-query'

describe('admin list URL state', () => {
  it('preserves page, search, status, and internal user filters in API URLs', () => {
    const params = new URLSearchParams('page=3&search=1005&status=pending&user=7')
    expect(buildAdminListPath('/api/admin/orders', params, ['search', 'status', 'user']))
      .toBe('/api/admin/orders?page=3&limit=25&search=1005&status=pending&user=7')
    expect(readListPage(params)).toBe(3)
  })

  it('resets pagination when a search or filter changes', () => {
    const params = new URLSearchParams('page=4&search=old')
    const changed = updateListQuery(params, 'status', 'paid')
    expect(changed.get('page')).toBeNull()
    expect(changed.get('search')).toBe('old')
    expect(changed.get('status')).toBe('paid')
  })

  it('uses a deliberate search debounce', () => {
    expect(SEARCH_DEBOUNCE_MS).toBe(300)
  })
})
