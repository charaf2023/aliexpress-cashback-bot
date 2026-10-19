import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderCustomerAppPage } from './src/customer-app'

describe('Telegram support handoff', () => {
  it.each([['ar', 'الدعم عبر Telegram'], ['en', 'Support on Telegram'], ['fr', 'Assistance sur Telegram']] as const)('%s uses approved external support destination', (locale, label) => {
    const html = renderCustomerAppPage('/app/support', locale, {})
    expect(html).toContain(label)
    expect(html).toContain('href="https://t.me/AliCashbackDZBot" target="_blank" rel="noopener noreferrer"')
    expect(html).not.toMatch(/data-support-(create|reply|live)|customer-conversation/)
  })
  it('contains no Website ticket API callers or polling controller', () => {
    const source = readFileSync('site/src/customer-app.ts', 'utf8')
    expect(source).not.toMatch(/\/api\/customer\/support|supportPoller|stopCustomerSupportPolling|submitSupport/)
  })
})
