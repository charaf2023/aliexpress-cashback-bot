import { describe, expect, it } from 'vitest'
import {
  assertCompleteNotificationCatalog,
  CUSTOMER_NOTIFICATION_CATALOG,
  CUSTOMER_NOTIFICATION_EVENT_TYPES,
  parseCustomerNotification,
  renderCustomerNotification,
} from './catalog'

describe('customer lifecycle notification catalog', () => {
  it('has Arabic, English, and French semantics for every canonical event', () => {
    expect(assertCompleteNotificationCatalog()).toBe(true)
    expect(CUSTOMER_NOTIFICATION_EVENT_TYPES).toHaveLength(13)
  })

  it('defines payload, money, CTA, Telegram, and alias policy for every event', () => {
    expect(Object.keys(CUSTOMER_NOTIFICATION_CATALOG)).toEqual([...CUSTOMER_NOTIFICATION_EVENT_TYPES])
    expect(CUSTOMER_NOTIFICATION_CATALOG.cashback_settled).toMatchObject({
      amount: 'required', currency: 'required', ctaDestination: 'cashback', telegramEligible: true,
      compatibilityAliases: ['order_settled'],
    })
    expect(CUSTOMER_NOTIFICATION_CATALOG.support_reply_received.amount).toBe('prohibited')
    expect(CUSTOMER_NOTIFICATION_CATALOG.support_reply_received.telegramEligible).toBe(false)
    expect(CUSTOMER_NOTIFICATION_CATALOG.support_ticket_resolved.telegramEligible).toBe(true)
  })

  it('accepts exact decimal strings and preserves currency without arithmetic', () => {
    const parsed = parseCustomerNotification('cashback_settled', {
      kind: 'cashback_settled', orderSuffix: '1234', amount: '0.075000', currency: 'USD',
    })
    expect(parsed?.payload).toMatchObject({ amount: '0.075000', currency: 'USD' })
    expect(renderCustomerNotification(parsed!, 'en')).toMatchObject({ amount: '0.075000', currency: 'USD' })
  })

  it('renders legacy historical aliases without rewriting old rows', () => {
    expect(parseCustomerNotification('order_settled', { kind: 'settled', orderSuffix: '1234', amount: '2.5' })?.eventType).toBe('cashback_settled')
    expect(parseCustomerNotification('order_expired', { kind: 'expired', orderSuffix: '1234' })?.eventType).toBe('order_verification_expired')
    expect(parseCustomerNotification('order_invalid', { kind: 'invalid', orderSuffix: '1234' })?.eventType).toBe('cashback_cancelled')
    expect(parseCustomerNotification('withdrawal_replacement_requested', { kind: 'withdrawal_replacement_requested', amount: '5', replacementRequestId: 9 })?.eventType).toBe('payout_destination_replacement_required')
  })

  it('rejects malformed money, currency, missing fields, and unknown events', () => {
    expect(parseCustomerNotification('cashback_available', { kind: 'cashback_available', orderSuffix: '1234', amount: 1.2, currency: 'USD' })).toBeNull()
    expect(parseCustomerNotification('cashback_available', { kind: 'cashback_available', orderSuffix: '1234', amount: '1.2', currency: 'US$' })).toBeNull()
    expect(parseCustomerNotification('unknown', {})).toBeNull()
  })

  it('keeps provisional and settled wording precise in every locale', () => {
    for (const locale of ['ar', 'en', 'fr'] as const) {
      const detected = renderCustomerNotification(parseCustomerNotification('order_detected', { kind: 'order_detected', orderSuffix: '1234', amount: '0.075', currency: 'USD' })!, locale)
      const settled = renderCustomerNotification(parseCustomerNotification('cashback_settled', { kind: 'cashback_settled', orderSuffix: '1234', amount: '0.075', currency: 'USD' })!, locale)
      const available = renderCustomerNotification(parseCustomerNotification('cashback_available', { kind: 'cashback_available', orderSuffix: '1234', amount: '0.075', currency: 'USD' })!, locale)
      expect(detected.title).not.toMatch(/paid|profit/i)
      expect(settled.body).not.toBe(available.body)
    }
  })
})
