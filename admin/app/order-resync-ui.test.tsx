import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderResyncAction } from './OrderResyncAction'

describe('OrderResyncAction', () => {
  it('shows the guarded provider re-check only to an eligible finance actor', () => {
    const html = renderToStaticMarkup(<OrderResyncAction
      orderId="987654321098"
      canResync
      availableAt={null}
      onRefresh={() => {}}
    />)
    expect(html).toContain('Re-check Order')
    expect(html).toContain('Funded, reserved, and paid cashback will not be reduced or rewritten.')
    expect(html).toContain('Required admin reason')
    expect(html).toContain('not a manual status or cashback edit')
  })

  it('renders nothing without finance authorization', () => {
    expect(renderToStaticMarkup(<OrderResyncAction
      orderId="987654321098"
      canResync={false}
      availableAt={null}
      onRefresh={() => {}}
    />)).toBe('')
  })

  it('disables the action while its per-order cooldown is active', () => {
    const html = renderToStaticMarkup(<OrderResyncAction
      orderId="987654321098"
      canResync
      availableAt="2999-01-01T00:00:00.000Z"
      onRefresh={() => {}}
    />)
    expect(html).toContain('Re-check cooldown active')
    expect(html).toContain('disabled=""')
  })
})
