import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RejectWithdrawal } from './RejectWithdrawal'

const summary = {
  id: 1, amountUsd: '5.1250003', method: 'usdt_wallet',
  destination: '\u2022\u2022\u2022\u2022FAKE', itemCount: 2,
  rejectionEligible: true, canReject: true,
}

describe('masked withdrawal rejection confirmation', () => {
  it('renders the financial effect, safe summary, and no-payment statement', () => {
    const html = renderToStaticMarkup(<RejectWithdrawal withdrawal={summary} onRefresh={() => {}}/>)
    expect(html).toContain("returns the reserved cashback to the customer")
    expect(html).toContain('No payment is sent.')
    expect(html).toContain('5.1250003')
    expect(html).toContain('Required reason')
    expect(html).toContain('Masked destination')
    expect(html).not.toMatch(/wallet_address|phone_number|payload|DATABASE_URL/)
  })
  it.each([{ canReject: false }, { rejectionEligible: false }])('hides control when server authority denies %j', changes => {
    expect(renderToStaticMarkup(<RejectWithdrawal withdrawal={{ ...summary, ...changes }} onRefresh={() => {}}/>)).toBe('')
  })
  it('guards double submits, keeps the replay key, and reloads on success or conflict', () => {
    const source = readFileSync(resolve('admin/app/RejectWithdrawal.tsx'), 'utf8')
    expect(source).toContain('if (inFlight.current) return')
    expect(source).toContain('if (!request.current) request.current =')
    expect(source).toContain('caught.status === 409')
    expect(source.match(/onRefresh\(/g)).toHaveLength(2)
    expect(source).not.toContain('request.current = null')
    expect(source).not.toContain('window.location')
  })
})
