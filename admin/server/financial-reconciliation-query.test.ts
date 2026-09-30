import { describe, expect, it } from 'vitest'
import { parseFinancialReconciliationPageInput } from './financial-reconciliation-query'

describe('financial reconciliation queue filters',()=>{
  it('defaults to open and accepts allowlisted filters with exact order identifiers',()=>{
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api'))).toEqual({page:1,limit:25,reviewStatus:'open'})
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?reviewStatus=acknowledged&conflictType=commission_reduced_after_funding&cashbackState=paid&providerStatus=Invalid&detectionSource=scheduled&ageHours=72&user=42&order=123456789012')))
      .toMatchObject({reviewStatus:'acknowledged',conflictType:'commission_reduced_after_funding',cashbackState:'paid',providerStatus:'Invalid',detectionSource:'scheduled',ageHours:72,userId:42,orderId:'123456789012'})
  })
  it('rejects forged status, type, age, customer, and control characters',()=>{
    for(const query of ['reviewStatus=broken','conflictType=unknown','cashbackState=unknown','providerStatus=Refunded','detectionSource=client','ageHours=-1','user=0','order=%00'])
      expect(parseFinancialReconciliationPageInput(new URL(`https://admin.test/api?${query}`))).toBeNull()
  })
  it('supports all statuses and bounded pagination',()=>{
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?reviewStatus=all&page=2&limit=100'))).toEqual({page:2,limit:100})
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?page=0'))).toBeNull()
    expect(parseFinancialReconciliationPageInput(new URL('https://admin.test/api?limit=101'))).toBeNull()
  })
})
