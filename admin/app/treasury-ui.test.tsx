import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CurrencyTreasurySection, formatTreasuryMoney } from './TreasuryPage'

const row={currency:'USD',estimatedAliExpressCommission:'5',estimatedCustomerCashback:'1.25',estimatedCashlyGrossShare:'3.75',settledWaitingFunding:'2.5',availableLiability:'3.75',reservedLiability:'4.125',fundedPayableLiability:'7.875',totalEarnedOutstandingLiability:'10.375',paidHistorical:'9',pendingItemCount:1,settledWaitingCount:2,availableItemCount:3,reservedItemCount:4,activeWithdrawalCount:1}

describe('Treasury and Liabilities UI',()=>{
  it('formats decimal strings without numeric conversion or rounding',()=>{
    expect(formatTreasuryMoney('12345678901234567890.123400','USD')).toBe('USD 12,345,678,901,234,567,890.1234')
  })
  it('renders canonical current position cards and labels provisional as not owed',()=>{
    const html=renderToStaticMarkup(<CurrencyTreasurySection row={row}/>)
    expect(html).toContain('Available to customers')
    expect(html).toContain('Reserved for withdrawals')
    expect(html).toContain('Funded / payable liability')
    expect(html).toContain('Total earned outstanding')
    expect(html).toContain('Estimated AliExpress Commission')
    expect(html).toContain('Estimated Customer Cashback — Not yet owed')
    expect(html).toContain('Estimated Cashly Gross Share')
    expect(html).toContain('estimate only')
    expect(html).toContain('not profit')
    expect(html).toContain('partial legs remain reserved')
  })
  it('does not claim Cashly has a cash-on-hand ledger or convert currencies',()=>{
    const source=readFileSync('admin/app/TreasuryPage.tsx','utf8')
    expect(source).toContain('does not record an authoritative bank or wallet cash balance')
    expect(source).toContain('Per currency · no FX conversion')
    expect(source).not.toMatch(/Number\(value\)|parseFloat|toFixed/)
  })
  it('uses responsive shared dark Admin tokens',()=>{
    const css=readFileSync('admin/app/styles.css','utf8')
    expect(css).toContain('.treasury-page')
    expect(css).toContain('var(--admin-card)')
    expect(css).toContain('@media(max-width:560px)')
  })
})
