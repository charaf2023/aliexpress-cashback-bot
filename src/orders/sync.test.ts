import { beforeEach, describe, expect, it, vi } from 'vitest'

const reconcile = vi.fn()
vi.mock('../db/client', () => ({ createDatabase: () => ({
  select: () => ({ from: async () => [{ rowCount: 1 }] }),
}) }))
vi.mock('./reconciliation', () => ({
  reconcileNormalizedParentOrders: (...args: unknown[]) => reconcile(...args),
}))

import { optionalProviderMoney, syncAffiliateOrderQueries } from './sync'

const env = {
  DATABASE_URL: 'unused', ALIEXPRESS_APP_KEY: 'key', ALIEXPRESS_APP_SECRET: 'secret',
  ALIEXPRESS_TRACKING_ID: 'bot',
  ALIEXPRESS_SHIP_TO_COUNTRY: 'DZ',
}

beforeEach(() => {
  reconcile.mockReset().mockResolvedValue({
    resultCode:'reconciled',claimBefore:'awaiting_order',claimAfter:'pending',changedOrderCount:1,
    itemsCreated:1,itemsSettled:0,itemsCancelled:0,itemsReversed:0,settlementIssues:0,warnings:[],
  })
})

describe('scheduled order synchronization shared reconciliation integration', () => {
  it('normalizes live numeric provider money from minor units without rescaling decimal strings', () => {
    expect(optionalProviderMoney(25)).toBe('0.25')
    expect(optionalProviderMoney(358)).toBe('3.58')
    expect(optionalProviderMoney(1)).toBe('0.01')
    expect(optionalProviderMoney('0.25')).toBe('0.25')
    expect(optionalProviderMoney('10.00')).toBe('10.00')
    expect(() => optionalProviderMoney(0.25)).toThrow(/minor units/)
  })

  it('normalizes live numeric provider economics before reconciliation', async () => {
    const listOrders = vi.fn().mockResolvedValue({ httpStatus:200,data:{
      aliexpress_affiliate_order_list_response:{resp_result:{resp_code:200,result:{total_page_no:1,orders:{order:[{
        order_id:'PARENT-1',sub_order_id:'SUB-1',tracking_id:'bot',ship_to_country:'DZ',
        order_status:'Payment Completed',settled_currency:'USD',paid_amount:358,
        estimated_paid_commission:25,
      }]}}}},
    }})
    await syncAffiliateOrderQueries(env,[{status:'Payment Completed',timeType:'Payment Completed Time',lookbackHours:24}],{listOrders})
    expect(reconcile.mock.calls[0][1][0]).toMatchObject({
      paidAmount:'3.58', estimatedPaidCommission:'0.25',
    })
  })

  it('fetches first, then sends one normalized parent observation to the trusted boundary', async () => {
    const listOrders = vi.fn().mockResolvedValue({ httpStatus:200,data:{
      aliexpress_affiliate_order_list_response:{resp_result:{resp_code:200,result:{total_page_no:1,orders:{order:[{
        order_id:'PARENT-1',sub_order_id:'SUB-1',tracking_id:'bot',ship_to_country:'DZ',
        order_status:'Payment Completed',settled_currency:'USD',estimated_paid_commission:'10.00',
      }]}}}},
    }})
    const result=await syncAffiliateOrderQueries(env,[{status:'Payment Completed',timeType:'Payment Completed Time',lookbackHours:24}],{listOrders})
    expect(listOrders).toHaveBeenCalledTimes(1)
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(reconcile.mock.calls[0][0]).toBe('PARENT-1')
    expect(reconcile.mock.calls[0][1][0]).toMatchObject({subOrderId:'SUB-1',estimatedPaidCommission:'10.00'})
    expect(result).toMatchObject({recordsFetched:1,eligibleRecords:1,recordsUpserted:1,reconciliation:{claimsResolvedToPending:1,itemsCreated:1}})
  })

  it('does not invoke reconciliation for tracking or country conflicts', async () => {
    const listOrders = vi.fn().mockResolvedValue({httpStatus:200,data:{
      aliexpress_affiliate_order_list_response:{resp_result:{resp_code:200,result:{total_page_no:1,orders:{order:[
        {order_id:'PARENT-1',sub_order_id:'SUB-1',tracking_id:'other',ship_to_country:'DZ',order_status:'Payment Completed'},
        {order_id:'PARENT-2',sub_order_id:'SUB-2',tracking_id:'bot',ship_to_country:'ZZ',order_status:'Payment Completed'},
      ]}}}},
    }})
    const result=await syncAffiliateOrderQueries(env,[{status:'Payment Completed',timeType:'Payment Completed Time',lookbackHours:24}],{listOrders})
    expect(reconcile).not.toHaveBeenCalled()
    expect(result.eligibleRecords).toBe(0)
  })

  it('accepts a provider-verified non-DZ destination without consulting the legacy global default', async () => {
    const listOrders = vi.fn().mockResolvedValue({httpStatus:200,data:{
      aliexpress_affiliate_order_list_response:{resp_result:{resp_code:200,result:{total_page_no:1,orders:{order:[
        {order_id:'PARENT-FR',sub_order_id:'SUB-FR',tracking_id:'bot',ship_to_country:'FR',order_status:'Payment Completed'},
      ]}}}},
    }})
    const result=await syncAffiliateOrderQueries(env,[{status:'Payment Completed',timeType:'Payment Completed Time',lookbackHours:24}],{listOrders})
    expect(reconcile).toHaveBeenCalledWith('PARENT-FR', [expect.objectContaining({ shipToCountry: 'FR' })], expect.any(Date), env, 'scheduled')
    expect(result.eligibleRecords).toBe(1)
  })
})
