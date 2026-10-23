import{readFileSync}from'node:fs'
import{describe,expect,it}from'vitest'
import{renderCustomerAppPage}from'./customer-app'

const styles=readFileSync('site/src/styles.css','utf8')
const notification={id:41,eventType:'cashback_available',title:'Available',body:'Cashback available.',createdAt:'2026-10-13T12:00:00.000Z',ctaPath:'/app/cashback',amount:'1.25',currency:'USD',readAt:null,unread:true}
describe('customer unread notification UX',()=>{
 it('hides a zero badge and renders exact and capped global counts',()=>{
  const empty={items:[],page:1,totalPages:1,total:0}
  expect(renderCustomerAppPage('/app/notifications','en',empty,false,0)).not.toContain('data-customer-unread-count')
  expect(renderCustomerAppPage('/app/notifications','en',empty,false,5)).toContain('>5</span>')
  expect(renderCustomerAppPage('/app/notifications','en',empty,false,1)).toContain('aria-label="1 unread notification"')
  expect(renderCustomerAppPage('/app/notifications','en',empty,false,10)).toContain('>9+</span>')
  const shell=renderCustomerAppPage('/app','en',{promotion:{generatedAt:'2026-10-15T00:00:00.000Z',campaign:null},dashboard:{locale:'en',balance:{availableUsd:'0',processingUsd:'0',totalUsd:'0',paidUsd:'0',minimumWithdrawalUsd:'5.00',canRequestWithdrawal:false,remainingToMinimumUsd:'5.00',excludedNonUsdItemCount:0},counts:{trackedOrderCount:0,withdrawalCount:0},destination:{code:'DZ',confirmed:true,providerSupported:true},estimatedEarningsUsd:'0'}},false,5)
  expect(shell).toContain('class="customer-notification-bell')
  expect(shell).toContain('href="/app/notifications"')
  expect(shell).not.toMatch(/customer-nav-link[^>]*href="\/app\/notifications"/)
 })
 it('distinguishes unread cards without marking them during render',()=>{
  const unread=renderCustomerAppPage('/app/notifications','en',{items:[notification],page:1,totalPages:1,total:1},false,1)
  const read=renderCustomerAppPage('/app/notifications','en',{items:[{...notification,unread:false,readAt:'2026-10-13T12:01:00.000Z'}],page:1,totalPages:1,total:1},false,0)
  expect(unread).toContain('is-unread')
  expect(unread).toContain('data-unread="true"')
  expect(read).not.toContain('is-unread')
  expect(unread).not.toContain('/read`')
 })
 it('uses accessible red-neon and reduced-motion-safe styling',()=>{
  expect(styles).toContain('.customer-unread-badge')
  expect(styles).toContain('#ff365f')
  expect(styles).toContain('prefers-reduced-motion:reduce')
 })
})
