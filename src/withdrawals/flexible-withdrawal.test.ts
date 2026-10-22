import { describe, expect, it } from 'vitest'
import { addExactUsd, compareExactUsd, subtractExactUsd } from './exact-decimal'
import { parseWithdrawalDraftAllocations } from './drafts'
import { renderCustomerWithdrawalHistory } from '../telegram/history'

describe('flexible customer withdrawals',()=>{
  const usdt={paymentMethodId:1,methodCode:'usdt_wallet',displayName:'USDT',amountUsd:'5.0000001',destinationType:'usdt_wallet' as const,destinationData:{walletNetwork:'TRC20',walletAddress:'SYNTHETIC-WALLET-A81F'}}
  const mobile={paymentMethodId:2,methodCode:'mobile_topup',displayName:'Mobile Top-up',amountUsd:'5.27',destinationType:'mobile_topup' as const,destinationData:{phoneNumber:'0000002841',mobileOperator:'Demo operator'}}
  it('preserves exact full-balance arithmetic beyond JavaScript floating-point precision',()=>{
    expect(addExactUsd([usdt.amountUsd,mobile.amountUsd])).toBe('10.2700001')
    expect(subtractExactUsd('10.2700001',usdt.amountUsd)).toBe('5.27')
    expect(compareExactUsd(addExactUsd(['5','3','2.27']),'10.27')).toBe(0)
  })
  it('keeps one allocation per method and validates typed destinations',()=>{
    expect(parseWithdrawalDraftAllocations([usdt,mobile])).toHaveLength(2)
    expect(parseWithdrawalDraftAllocations([usdt,{...usdt,amountUsd:'1'}])).toEqual([])
    expect(parseWithdrawalDraftAllocations([{...mobile,destinationData:{}}])).toEqual([])
    expect(parseWithdrawalDraftAllocations([{...usdt,destinationData:{...usdt.destinationData,accountNumber:'forged'}}])).toEqual([])
    expect(parseWithdrawalDraftAllocations([{...mobile,destinationData:{phoneNumber:mobile.destinationData.phoneNumber}}])).toEqual([])
  })
  it('renders split history with masked destinations only',()=>{
    const rendered=renderCustomerWithdrawalHistory([{amountUsd:'10.2700001',status:'requested',method:'allocations',destination:'',requestedDate:'18 Sep 2026',allocations:[
      {method:'USDT',amountUsd:'5.0000001',destination:'SYNTHETIC-WALLET-A81F',context:'TRC20'},
      {method:'Mobile Top-up',amountUsd:'5.27',destination:'0000002841',context:'Demo operator'},
    ]}])
    expect(rendered).toContain('USDT')
    expect(rendered).toContain('A81F')
    expect(rendered).toContain('2841')
    expect(rendered).not.toContain('SYNTHETIC-WALLET')
    expect(rendered).not.toContain('0000002841')
  })
})
