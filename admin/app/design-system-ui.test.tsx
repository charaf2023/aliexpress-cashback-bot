import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { ADMIN_NAVIGATION_PATHS, AdminApp } from './AdminApp'
import {
  Banner,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  MetricCard,
  PageHeader,
  StatusBadge,
} from './design-system'
import { browserSidebarStorage, readSidebarPreference, SIDEBAR_PREFERENCE_KEY, writeSidebarPreference } from './sidebar-state'

describe('unified Admin design system',()=>{
  it('renders the shared page, metric, status, table, banner, and async-state primitives',()=>{
    const html=renderToStaticMarkup(<>
      <PageHeader title="Orders" description="Current claims"/>
      <MetricCard label="Orders" value="12" tone="blue" icon="orders"/>
      <StatusBadge label="Paid" tone="green"/>
      <Banner tone="amber" title="Attention">Review required</Banner>
      <DataTable heads={['Order','Status']} label="Orders"><tr><td>#1</td><td>Paid</td></tr></DataTable>
      <EmptyState title="No withdrawals yet" description="Customer payouts will appear here."/>
      <LoadingState/><ErrorState message="Could not load funding data."/>
    </>)
    expect(html).toContain('Access protected')
    expect(html).toContain('tone-blue')
    expect(html).toContain('tone-green')
    expect(html).toContain('aria-label="Orders"')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('role="alert"')
  })

  it('persists only a non-sensitive boolean sidebar preference and fails safely when storage is unavailable',()=>{
    const values=new Map<string,string>()
    const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)}}
    expect(readSidebarPreference(storage)).toBe(false)
    writeSidebarPreference(true,storage)
    expect(values.get(SIDEBAR_PREFERENCE_KEY)).toBe('true')
    expect(readSidebarPreference(storage)).toBe(true)
    expect(browserSidebarStorage()).toBe(null)
    expect(readSidebarPreference({getItem:()=>{throw new Error('blocked')},setItem:()=>{}})).toBe(false)
    expect(()=>writeSidebarPreference(false,{getItem:()=>null,setItem:()=>{throw new Error('blocked')}})).not.toThrow()
  })

  it('renders grouped navigation with a named icon, tooltip, and current-page state for every primary route',()=>{
    expect(ADMIN_NAVIGATION_PATHS).toEqual([
      '/','/analytics','/treasury','/operations','/exceptions','/orders','/funding','/withdrawals',
      '/financial-reconciliation','/users','/team','/support','/notifications','/home-promotions','/settings',
    ])
    const html=renderToStaticMarkup(<MemoryRouter initialEntries={['/funding']}><AdminApp/></MemoryRouter>)
    for(const label of ['Dashboard','Analytics','Operations','Orders','Funding','Withdrawals','Users','Notifications','Settings'])expect(html).toContain(`data-tooltip="${label}"`)
    expect(html).not.toContain('data-tooltip="Team &amp; Roles"')
    expect(html).not.toContain('data-tooltip="Treasury &amp; Liabilities"')
    expect(html).not.toContain('data-tooltip="Financial Reconciliation"')
    expect(html).toContain('aria-current="page"')
    expect(html).toContain('aria-label="Collapse sidebar"')
    expect(html).toContain('aria-controls="admin-sidebar"')
    expect(html).not.toContain('>D</span>')
  })

  it('defines a responsive drawer, keyboard handling, visible active state, accessible tooltips, and reduced motion',()=>{
    const source=readFileSync('admin/app/AdminApp.tsx','utf8')
    const css=readFileSync('admin/app/styles.css','utf8')
    expect(source).toContain("event.key==='Escape'")
    expect(source).toContain("event.key!=='Tab'")
    expect(source).toContain("document.body.style.overflow='hidden'")
    expect(source).toContain('menuButtonRef.current?.focus()')
    expect(css).toContain('.sidebar-collapsed .content')
    expect(css).toContain('[data-tooltip]:focus-visible::before')
    expect(css).toContain('.sidebar nav a.active::after')
    expect(css).toContain('@media(max-width:900px)')
    expect(css).toContain('@media(prefers-reduced-motion:reduce)')
  })

  it('keeps every existing route mounted after the shell refactor',()=>{
    const source=readFileSync('admin/app/AdminApp.tsx','utf8')
    for(const route of ['operations','orders/:orderId','funding/:id','withdrawals/:id','financial-reconciliation/:id','users/:id','notifications/:id','analytics','treasury','settings'])expect(source).toContain(`path="/${route}"`)
  })

  it('uses the same semantic order-status colors as the customer experience',()=>{
    const source=readFileSync('admin/app/AdminApp.tsx','utf8')
    expect(source).toContain("if(normalized==='awaiting_order')return 'amber'")
    expect(source).toContain("if(normalized==='pending')return 'blue'")
    expect(source).toContain("if(normalized==='settled_waiting_withdrawal')return 'purple'")
    expect(source).toContain("if(['available','paid'].includes(normalized))return 'green'")
    expect(source).toContain("if(['cancelled','reversed'].includes(normalized))return 'red'")
  })
})
