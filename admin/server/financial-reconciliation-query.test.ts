import { describe, expect, it } from 'vitest'
import { parseFinancialReconciliationPageInput } from './financial-reconciliation-query'

describe('financial reconciliation queue filters',()=>{
  it('defaults to open and accepts only canonical allowlisted filters',()=>{
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api'))).toMatchObject({page:1,limit:25,status:'open'})
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?status=acknowledged&severity=critical&category=funding&resolutionKind=false_positive&entityType=funding_batch&detectedHours=72&currency=usd')))
      .toMatchObject({status:'acknowledged',severity:'critical',category:'funding',resolutionKind:'false_positive',entityType:'funding_batch',detectedHours:72,currency:'USD'})
  })
  it('rejects forged canonical filters and malformed currency/period',()=>{
    for(const query of ['status=broken','severity=urgent','category=ledger','resolutionKind=ignored','entityType=customer','detectedHours=-1','currency=US%00'])
      expect(parseFinancialReconciliationPageInput(new URL(`https://admin.test/api?${query}`))).toBeNull()
  })
  it('supports all statuses and bounded pagination',()=>{
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?status=all&page=2&limit=100'))).toMatchObject({page:2,limit:100,status:undefined})
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?page=0'))).toBeNull()
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?limit=101'))).toBeNull()
  })
})
