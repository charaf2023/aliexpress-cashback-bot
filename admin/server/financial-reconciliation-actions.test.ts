import { describe, expect, it, vi } from 'vitest'

const {execute}=vi.hoisted(()=>({execute:vi.fn()}))
vi.mock('./action-db',()=>({createActionDatabase:()=>({execute})}))
import { parseFinancialReconciliationReviewBody, reviewFinancialReconciliationConflict } from './financial-reconciliation-actions'

describe('financial reconciliation review contract',()=>{
  it('requires idempotency, a reason, and explicit review confirmation',()=>{
    const valid={idempotencyKey:'reconciliation-review-0001',reason:'Finance reviewed the provider discrepancy',confirmReview:true}
    expect(parseFinancialReconciliationReviewBody(valid)).toEqual(valid)
    expect(parseFinancialReconciliationReviewBody({...valid,confirmReview:false})).toBeNull()
    expect(parseFinancialReconciliationReviewBody({...valid,rawDestination:'sensitive'})).toBeNull()
    expect(parseFinancialReconciliationReviewBody({...valid,reason:'x'})).toBeNull()
  })
  it('calls only the guarded SECURITY DEFINER review function and maps safe output',async()=>{
    execute.mockResolvedValueOnce({rows:[{result_code:'acknowledge',resulting_status:'acknowledged',resolution_kind:null,reviewed_at:'2026-09-30T10:00:00Z'}]})
    await expect(reviewFinancialReconciliationConflict({conflictId:8,action:'acknowledge',actorSubject:'verified-subject',actorEmail:'finance@example.test',actorRole:'finance',requestId:'request-1',idempotencyKey:'reconciliation-review-0001',reason:'Reviewed discrepancy'},{ADMIN_ACTIONS_DATABASE_URL:'unused'}))
      .resolves.toMatchObject({resultCode:'acknowledge',resultingStatus:'acknowledged',resolutionKind:null,reviewedAt:'2026-09-30T10:00:00.000Z'})
    expect(execute).toHaveBeenCalledTimes(1)
  })
})
