import { describe, expect, it } from 'vitest'
import { parseCancelFundingBody, parseConfirmFundingBody, parseCreateFundingDraftBody } from './funding-actions'

const key='funding-idempotency-key-0001'
describe('funding admin request validation',()=>{
  it('requires a nonempty explicit selected set and fixed currency/reason confirmation for draft creation',()=>{
    expect(parseCreateFundingDraftBody({currency:'USD',cashbackItemIds:[1,2],reason:'Statement verified',idempotencyKey:key,confirmSelection:true})).toMatchObject({currency:'USD',cashbackItemIds:[1,2]})
    expect(parseCreateFundingDraftBody({currency:'USD',cashbackItemIds:[1,1],reason:'Statement verified',idempotencyKey:key,confirmSelection:true})).toBeNull()
    expect(parseCreateFundingDraftBody({currency:'USD',cashbackItemIds:[],reason:'Statement verified',idempotencyKey:key,confirmSelection:true})).toBeNull()
    expect(parseCreateFundingDraftBody({currency:'USD',cashbackItemIds:[1],reason:'Statement verified',idempotencyKey:key,confirmSelection:false})).toBeNull()
    expect(parseCreateFundingDraftBody({currency:'USD',cashbackItemIds:[1],amount:'3',reason:'Statement verified',idempotencyKey:key,confirmSelection:true})).toBeNull()
  })
  it('accepts fixed exact-decimal externally received amount and rejects float/scientific/malformed values',()=>{
    const valid={netReceivedAmount:'10.27',externalReference:'BANK-REF-1',reason:'Verified external receipt',idempotencyKey:key,confirmFundsReceived:true}
    expect(parseConfirmFundingBody(valid)?.netReceivedAmount).toBe('10.27')
    for(const amount of [10.27,'1e2','NaN','Infinity','-0.01','01.00','1.','']) expect(parseConfirmFundingBody({...valid,netReceivedAmount:amount})).toBeNull()
    expect(parseConfirmFundingBody({...valid,confirmFundsReceived:false})).toBeNull()
    expect(parseConfirmFundingBody({...valid,destination:'anything'})).toBeNull()
  })
  it('requires confirmed cancellation and rejects unexpected edit fields',()=>{
    expect(parseCancelFundingBody({reason:'Duplicate statement',idempotencyKey:key,confirmCancel:true})).not.toBeNull()
    expect(parseCancelFundingBody({reason:'Duplicate statement',idempotencyKey:key,confirmCancel:false})).toBeNull()
    expect(parseCancelFundingBody({reason:'Duplicate statement',idempotencyKey:key,confirmCancel:true,status:'confirmed'})).toBeNull()
  })
})
