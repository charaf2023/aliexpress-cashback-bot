import { describe, expect, it } from 'vitest'
import { parseCreateExpenseCategory, parseExpenseMutation, parseUpdateExpenseCategory, parseVoidExpense } from './expense-actions'

const base={
  expenseName:'Neon',categoryId:1,amount:'19.00',currency:'USD',reportingAmountUsd:'19',
  exchangeRateToUsd:null,conversionDate:null,conversionSourceNote:null,incurredAt:'2026-10-02',
  servicePeriodStart:null,servicePeriodEnd:null,expenseType:'fixed',recurrenceType:'monthly',vendor:'Neon',
  campaignName:null,marketingChannel:null,relatedWithdrawalId:null,relatedAllocationId:null,notes:null,
  reason:'October database service',idempotencyKey:'expense-request-0001',confirm:true,
}

describe('expense action parsing',()=>{
  it('accepts exact USD amounts without conversion metadata',()=>{
    expect(parseExpenseMutation(base)).toMatchObject({amount:'19.00',reportingAmountUsd:'19',currency:'USD'})
  })
  it('accepts non-USD only with an explicit reporting amount and conversion evidence',()=>{
    expect(parseExpenseMutation({...base,amount:'2700',currency:'DZD',reportingAmountUsd:'10',exchangeRateToUsd:'0.003703703704',conversionDate:'2026-10-02',conversionSourceNote:'Invoice conversion used by Finance'})).not.toBeNull()
    expect(parseExpenseMutation({...base,currency:'DZD'})).toBeNull()
  })
  it('rejects frontend-supplied actor identity and invalid exact money',()=>{
    expect(parseExpenseMutation({...base,actorSubject:'spoofed-subject'})).toBeNull()
    expect(parseExpenseMutation({...base,amount:'1.1234567',reportingAmountUsd:'1.1234567'})).toBeNull()
    expect(parseExpenseMutation({...base,amount:'NaN',reportingAmountUsd:'NaN'})).toBeNull()
  })
  it('validates service periods and immutable action confirmations',()=>{
    expect(parseExpenseMutation({...base,servicePeriodStart:'2026-10-10',servicePeriodEnd:'2026-10-01'})).toBeNull()
    expect(parseVoidExpense({reason:'Duplicate invoice',idempotencyKey:'expense-void-000001',confirm:true})).not.toBeNull()
    expect(parseVoidExpense({reason:'Duplicate invoice',idempotencyKey:'expense-void-000001',confirm:false})).toBeNull()
  })
  it('validates dynamic category create and compare-and-set update requests',()=>{
    expect(parseCreateExpenseCategory({code:'creator_sponsorships',displayName:'Creator sponsorships',reason:'New acquisition channel',idempotencyKey:'category-create-0001',confirm:true})).not.toBeNull()
    expect(parseCreateExpenseCategory({code:'Invalid Code',displayName:'Bad',reason:'No',idempotencyKey:'category-create-0001',confirm:true})).toBeNull()
    expect(parseUpdateExpenseCategory({displayName:'Marketing',enabled:false,expectedUpdatedAt:'2026-10-02T00:00:00.000Z',reason:'Temporarily unused',idempotencyKey:'category-update-0001',confirm:true})).not.toBeNull()
  })
})
