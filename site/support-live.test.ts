import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderCustomerAppPage } from './src/customer-app'

describe('customer canonical support live view', () => {
  it('renders canonical ordering metadata and labels staff as Cashly Support', () => {
    const html = renderCustomerAppPage('/app/support/10000000-0000-4000-8000-000000000001', 'en', {
      ticket: {
        reference: '10000000-0000-4000-8000-000000000001', category: 'order', status: 'waiting_customer',
        createdAt: '2026-10-10T00:00:00.000Z', updatedAt: '2026-10-10T00:00:01.000Z',
      },
      messages: [
        { sequence: 10, direction: 'customer', body: 'Help', createdAt: '2026-10-10T00:00:00.000Z' },
        { sequence: 11, direction: 'staff', body: 'We can help.', createdAt: '2026-10-10T00:00:01.000Z' },
      ],
    })
    expect(html).toContain('data-support-live')
    expect(html).toContain('data-support-sequence="10"')
    expect(html).toContain('data-support-sequence="11"')
    expect(html).toContain('Cashly Support')
    expect(html).not.toContain('Admin · Telegram')
  })

  it('polls only an open visible conversation and recovers gaps from the canonical sequence', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain("document.visibilityState==='hidden'")
    expect(source).toContain('?after=${last}')
    expect(source).toContain('window.setInterval(()=>void poll(),3000)')
    expect(source).toContain('if(item.sequence<=last)continue')
    expect(source).toContain('.sort((a,b)=>a.sequence-b.sequence)')
    expect(source).toContain('stopCustomerSupportPolling')
  })

  it('provides near-bottom scrolling and a New messages affordance', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).toContain('scrollHeight-messages.scrollTop-messages.clientHeight<80')
    expect(source).toContain("newButton.hidden=false")
    expect(source).toContain("newButton.hidden=true")
    expect(readFileSync('site/src/customer-app-i18n.ts', 'utf8')).toContain("newMessages: 'New messages'")
  })
})
