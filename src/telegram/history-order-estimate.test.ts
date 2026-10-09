import { describe, expect, it } from 'vitest'
import { t } from '../i18n/customer'
import { renderCustomerOrderHistory } from './history'

describe('Telegram customer order history estimates and identifiers', () => {
  it('shows complete parent IDs so equal suffixes remain distinguishable', () => {
    const text = renderCustomerOrderHistory([
      { orderId: '3076988276117995', date: '08 Oct 2026', status: 'awaiting_order', items: [], summary: {} },
      { orderId: '9999999999997995', date: '08 Oct 2026', status: 'awaiting_order', items: [], summary: {} },
    ], 'en')
    expect(text).toContain('3076988276117995')
    expect(text).toContain('9999999999997995')
    expect(text).not.toContain('sub_order_id')
  })

  it.each(['ar', 'en', 'fr'] as const)('labels the %s estimate as provisional', (locale) => {
    const text = renderCustomerOrderHistory([{
      orderId: '3076988276117995',
      date: '08 Oct 2026',
      status: 'pending',
      items: [{ status: 'pending', estimatedAmount: '0.075' }],
      summary: { estimated: '0.075' },
    }], locale)
    expect(text).toContain(t(locale, 'orders.status.estimated'))
    expect(text).toContain(t(locale, 'orders.estimate_note'))
  })
})
