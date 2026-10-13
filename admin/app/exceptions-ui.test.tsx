import { readFileSync } from 'node:fs'
import { describe,expect,it } from 'vitest'
import { formatExceptionAge,formatExceptionAmount } from './ExceptionsPage'

const page=readFileSync(new URL('./ExceptionsPage.tsx',import.meta.url),'utf8')
const app=readFileSync(new URL('./AdminApp.tsx',import.meta.url),'utf8')

describe('Exceptions / Needs Attention UI',()=>{
  it('renders the approved summary, queue, filters, and read-only detail language',()=>{
    for(const text of ['Urgent','Needs Attention','Oldest Unresolved','Customer Money Blocking','Support Overdue','Safe reference','Waiting since','Recommended action','Last safe activity','Open authoritative workspace'])expect(page).toContain(text)
    for(const filter of ['severity','category','age','entityType','assignedDomain','currency'])expect(page).toContain(`'${filter}'`)
    expect(page).toContain('This page does not change financial, support, notification, provider, or job state.')
    expect(page).not.toMatch(/force paid|force settled|raw sql/i)
  })
  it('adds capability-gated navigation and route',()=>{
    expect(app).toContain("path:'/exceptions'")
    expect(app).toContain('canViewExceptions')
    expect(app).toContain('<Route path="/exceptions" element={<ExceptionsPage/>}/>')
  })
  it('formats age integers and displays decimal money without arithmetic',()=>{
    expect(formatExceptionAge(3_600)).toBe('1h')
    expect(formatExceptionAge(86_400)).toBe('1d 0h')
    expect(formatExceptionAmount('123.450000','USD')).toBe('123.450000 USD')
    expect(page).not.toMatch(/parseFloat|toFixed/)
  })
})
