import { describe, expect, it } from 'vitest'
import { renderNotification } from './render'

describe('localized customer notifications', () => {
  it.each([
    ['ar', 'تم العثور على الطلب'],
    ['en', 'Order found'],
    ['fr', 'Commande trouvée'],
  ] as const)('renders order notifications in %s', (locale, phrase) => {
    const rendered = renderNotification({ kind: 'order_detected', orderSuffix: '1234', amount: '2.41' }, locale)
    expect(rendered.text).toContain(phrase)
    expect(rendered.text).toContain('••••1234')
  })

  it('does not expose provider lifecycle vocabulary or full identifiers', () => {
    const rendered = renderNotification({ kind: 'settled', orderSuffix: '1234', amount: '4.18' }, 'en')
    expect(rendered.text).not.toContain('settled_waiting_withdrawal')
    expect(rendered.text).not.toContain('waiting for funding')
    expect(rendered.text).not.toContain('provider')
  })
})
