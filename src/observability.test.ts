import {describe,expect,it} from 'vitest'
import {isUnexpectedServerError,safeRouteCategory} from './observability/runtime'

describe('Main Worker low-cardinality failure classification',()=>{
  it('uses fixed categories and never embeds path identifiers',()=>{
    expect(safeRouteCategory('/api/customer/support/secret-ticket-reference')).toBe('customer_support')
    expect(safeRouteCategory('/api/customer/orders/private-order-reference')).toBe('customer_orders')
    expect(safeRouteCategory('/auth/google/callback')).toBe('auth_google')
    expect(safeRouteCategory('/unrecognized/private-value')).toBe('public_or_asset')
  })
  it('does not classify intentional breaker 503 responses as Worker failures',async()=>{
    expect(await isUnexpectedServerError(Response.json({error:'feature_temporarily_unavailable'},{status:503}))).toBe(false)
    expect(await isUnexpectedServerError(Response.json({error:'unavailable'},{status:503}))).toBe(true)
    expect(await isUnexpectedServerError(new Response(null,{status:500}))).toBe(true)
    expect(await isUnexpectedServerError(new Response(null,{status:429}))).toBe(false)
  })
})
