import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StartWithdrawalProcessing } from './StartWithdrawalProcessing'
const summary = { id: 1, amountUsd: '5.1250003', method: 'usdt_wallet', destination: '\u2022\u2022\u2022\u2022FAKE', itemCount: 2, startProcessingEligible: true, canStartProcessing: true }
describe('masked processing confirmation', () => {
  it('renders required safe summary and explicit no-payment statement', () => {
    const html = renderToStaticMarkup(<StartWithdrawalProcessing withdrawal={summary} onRefresh={() => {}}/>)
    expect(html).toContain('No money is sent by this action.')
    expect(html).toContain('5.1250003')
    expect(html).toContain('Required reason')
    expect(html).toContain('Reserved cashback items')
    expect(html).not.toMatch(/wallet_address|phone_number|payload|DATABASE_URL/)
  })
  it.each([{ canStartProcessing: false }, { startProcessingEligible: false }])('hides control when server authority denies %j', changes => {
    expect(renderToStaticMarkup(<StartWithdrawalProcessing withdrawal={{ ...summary, ...changes }} onRefresh={() => {}}/>)).toBe('')
  })
  it('guards double submits, retains the original request on ambiguous failure, and refreshes on success/conflict', () => {
    const source = readFileSync(resolve('admin/app/StartWithdrawalProcessing.tsx'), 'utf8')
    expect(source).toContain('if (inFlight.current) return')
    expect(source).toContain('if (!request.current) request.current =')
    expect(source).toContain('caught.status === 409')
    expect(source.match(/onRefresh\(/g)).toHaveLength(2)
    expect(source).not.toContain('request.current = null')
    expect(source).not.toContain('window.location')
  })
})
