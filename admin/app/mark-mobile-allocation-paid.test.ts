import { describe, expect, it } from 'vitest'
import { calculateExpectedDzdPreview } from './MarkMobileAllocationPaid'

describe('mobile payout exact-decimal preview', () => {
  it('matches PostgreSQL positive numeric rounding without JavaScript Number arithmetic', () => {
    expect(calculateExpectedDzdPreview('8.00', '265')).toBe('2120.00')
    expect(calculateExpectedDzdPreview('5.1250003', '270')).toBe('1383.75')
    expect(calculateExpectedDzdPreview('0.01', '0.5')).toBe('0.01')
  })

  it('rejects malformed, exponential, zero, and over-precision inputs', () => {
    expect(calculateExpectedDzdPreview('8', '2.65e2')).toBeNull()
    expect(calculateExpectedDzdPreview('8', '0')).toBeNull()
    expect(calculateExpectedDzdPreview('8', '265.1234567890123')).toBeNull()
  })
})
