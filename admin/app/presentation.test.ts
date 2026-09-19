import { describe, expect, it } from 'vitest'
import {
  ADMIN_TIME_ZONE,
  ANALYTICS_CASHBACK_SCOPE_LABEL,
  DASHBOARD_PARENT_CLAIMS_LABEL,
  EMPTY_VALUE,
  adminStatus,
  formatAdminAmount,
  formatAdminDate,
  formatAdminUsd,
} from './presentation'

describe('admin presentation semantics', () => {
  it('formats exact USD strings without JavaScript floating point', () => {
    expect(formatAdminUsd('0')).toBe('$0.00')
    expect(formatAdminUsd('421.349')).toBe('$421.35')
    expect(formatAdminUsd('999999999999999999.995')).toBe('$1000000000000000000.00')
    expect(formatAdminUsd('not-money')).toBe(EMPTY_VALUE)
  })

  it('distinguishes known non-USD amounts from unavailable amounts', () => {
    expect(formatAdminAmount('12.345', 'EUR')).toBe('12.345 EUR')
    expect(formatAdminAmount(null, 'EUR')).toBe('Unavailable (EUR)')
    expect(formatAdminAmount('12.345', null)).toBe('12.345 (currency unavailable)')
  })

  it('uses one explicit Africa/Algiers timestamp policy', () => {
    expect(ADMIN_TIME_ZONE).toBe('Africa/Algiers')
    const rendered = formatAdminDate('2026-08-01T00:00:00.000Z')
    expect(rendered).toContain('01 Aug 2026')
    expect(rendered).toContain('01:00')
  })

  it('maps known internal states and fails visibly for unknown states', () => {
    expect(adminStatus('cashback', 'settled_waiting_withdrawal')).toEqual({
      label: 'Settled - waiting for funding',
      known: true,
    })
    expect(adminStatus('cashback', 'reserved_for_withdrawal')).toEqual({
      label: 'Withdrawal in progress',
      known: true,
    })
    expect(adminStatus('withdrawal', 'paid').label).toBe('Paid')
    expect(adminStatus('allocation', 'processing')).toEqual({
      label: 'Processing',
      known: true,
    })
    expect(adminStatus('allocation', 'future_state')).toEqual({
      label: 'Unknown status (future_state)',
      known: false,
    })
    expect(adminStatus('cashback', 'future_state')).toEqual({
      label: 'Unknown status (future_state)',
      known: false,
    })
  })

  it('uses accurate dashboard and mixed-currency analytics terminology', () => {
    expect(DASHBOARD_PARENT_CLAIMS_LABEL).toBe('Parent Cashback Claims')
    expect(ANALYTICS_CASHBACK_SCOPE_LABEL).toContain('Counts include all currencies')
    expect(ANALYTICS_CASHBACK_SCOPE_LABEL).toContain('monetary totals are USD only')
  })
})
