import { describe, expect, it } from 'vitest'
import { formatAdminUsd } from './AdminApp'

describe('admin exact USD display', () => {
  it('formats and rounds exact decimal strings without Number arithmetic', () => {
    expect(formatAdminUsd('0')).toBe('$0.00')
    expect(formatAdminUsd('421.349')).toBe('$421.35')
    expect(formatAdminUsd('999999999999999999.995')).toBe('$1000000000000000000.00')
  })

  it('rejects invalid runtime financial values from display', () => {
    expect(formatAdminUsd('not-money')).toBe('—')
  })
})
