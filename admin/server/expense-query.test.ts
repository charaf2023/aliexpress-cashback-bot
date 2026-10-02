import { describe, expect, it } from 'vitest'
import { EXPENSE_LIST_MAX_LIMIT, parseExpenseListInput } from '../worker'

const parse=(query='')=>parseExpenseListInput(new URL(`https://admin.test/api/admin/expenses${query?`?${query}`:''}`))

describe('expense ledger query contract',()=>{
  it('uses bounded pagination defaults',()=>{
    expect(parse()).toMatchObject({page:1,limit:25})
    expect(parse('page=1')).toMatchObject({page:1,limit:25})
  })

  it('accepts the UI page size and rejects values above the shared maximum',()=>{
    expect(EXPENSE_LIST_MAX_LIMIT).toBe(100)
    expect(parse(`page=1&limit=${EXPENSE_LIST_MAX_LIMIT}`)).toMatchObject({page:1,limit:100})
    expect(parse(`page=1&limit=${EXPENSE_LIST_MAX_LIMIT+1}`)).toBeNull()
    expect(parse('page=0&limit=25')).toBeNull()
  })

  it.each(['active','voided','superseded'] as const)('accepts %s expense status',status=>{
    expect(parse(`page=1&limit=100&status=${status}`)).toMatchObject({page:1,limit:100,status})
  })

  it('treats omitted or empty status as all states and rejects unknown states',()=>{
    expect(parse('status=')).toEqual({page:1,limit:25})
    expect(parse()).toEqual({page:1,limit:25})
    expect(parse('status=all')).toBeNull()
    expect(parse('status=deleted')).toBeNull()
  })

  it('accepts search, category, type, and their UI filter combination',()=>{
    expect(parse('search=Neon')).toMatchObject({search:'Neon'})
    expect(parse('category=infrastructure')).toMatchObject({category:'infrastructure'})
    expect(parse('type=one_time')).toMatchObject({expenseType:'one_time'})
    expect(parse('page=1&limit=100&status=active&search=Cloudflare&category=infrastructure&type=fixed'))
      .toEqual({page:1,limit:100,search:'Cloudflare',category:'infrastructure',expenseType:'fixed',status:'active'})
  })

  it('rejects invalid search, category, and type values without widening validation',()=>{
    expect(parse(`search=${'x'.repeat(65)}`)).toBeNull()
    expect(parse('category=Infrastructure')).toBeNull()
    expect(parse('category=x')).toBeNull()
    expect(parse('type=recurring')).toBeNull()
  })
})
