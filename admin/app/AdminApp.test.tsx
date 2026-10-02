import { describe, expect, it } from 'vitest'
import { formatAdminUsd } from './AdminApp'
import { AdminApiError } from './api'
import { EMPTY_VALUE } from './presentation'

describe('admin exact USD display', () => {
  it('formats and rounds exact decimal strings without Number arithmetic', () => {
    expect(formatAdminUsd('0')).toBe('$0.00')
    expect(formatAdminUsd('421.349')).toBe('$421.35')
    expect(formatAdminUsd('-12.345')).toBe('-$12.35')
    expect(formatAdminUsd('999999999999999999.995')).toBe('$1000000000000000000.00')
  })

  it('rejects invalid runtime financial values from display', () => {
    expect(formatAdminUsd('not-money')).toBe(EMPTY_VALUE)
  })
})

describe('admin API error presentation', () => {
  it('distinguishes not-found from an unavailable API', () => {
    expect(new AdminApiError(404).message).toContain('not found')
    expect(new AdminApiError(503).message).toContain('temporarily unavailable')
    expect(new AdminApiError(404).message).not.toBe(new AdminApiError(503).message)
  })

  it('distinguishes authentication failure from an authenticated capability denial', () => {
    expect(new AdminApiError(401).message.toLowerCase()).toContain('sign in')
    expect(new AdminApiError(403).message.toLowerCase()).toContain('do not have permission')
    expect(new AdminApiError(403).message).not.toBe(new AdminApiError(401).message)
  })
})
