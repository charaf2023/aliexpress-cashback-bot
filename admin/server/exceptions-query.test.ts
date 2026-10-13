import { describe,expect,it } from 'vitest'
import { parseExceptionsPageInput } from './exceptions-query'

describe('exception queue filters',()=>{
  it('accepts only bounded, allowlisted filters',()=>{
    expect(parseExceptionsPageInput(new URL('https://admin.test/api'))).toEqual({page:1,limit:25})
    expect(parseExceptionsPageInput(new URL('https://admin.test/api?page=2&limit=100&severity=urgent&category=funding&age=7d&entityType=funding_batch&assignedDomain=finance&currency=usd')))
      .toEqual({page:2,limit:100,severity:'urgent',category:'funding',ageBand:'7d',entityType:'funding_batch',assignedDomain:'finance',currency:'USD'})
  })
  it.each(['severity=critical','category=ledger','age=5h','entityType=user','assignedDomain=admin','currency=US%00','page=0','limit=101'])
    ('rejects invalid filter %s',(query)=>expect(parseExceptionsPageInput(new URL(`https://admin.test/api?${query}`))).toBeNull())
})
