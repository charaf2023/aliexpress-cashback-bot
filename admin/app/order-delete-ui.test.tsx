import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { canSubmitOrderDelete, OrderDeleteAction } from './OrderDeleteAction'

describe('Owner order deletion UI', () => {
  it('is hidden from non-Owners and requires reason, typed DELETE, and acknowledgement', () => {
    const render = (canDelete: boolean) => renderToStaticMarkup(<MemoryRouter><OrderDeleteAction
      orderId="123456789012" customer="Customer #7" status="awaiting_order" itemCount={0} canDelete={canDelete}/></MemoryRouter>)
    expect(render(false)).toBe('')
    expect(render(true)).toContain('Delete erroneous order')
    expect(canSubmitOrderDelete('Mistaken test order', 'DELETE', true)).toBe(true)
    expect(canSubmitOrderDelete('  ', 'DELETE', true)).toBe(false)
    expect(canSubmitOrderDelete('Mistaken test order', 'delete', true)).toBe(false)
    expect(canSubmitOrderDelete('Mistaken test order', 'DELETE', false)).toBe(false)
  })
})
