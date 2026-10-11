import { readFileSync } from 'node:fs'
import { describe,expect,it } from 'vitest'

const page=readFileSync('admin/app/OperationsPage.tsx','utf8')
const styles=readFileSync('admin/app/styles.css','utf8')

describe('Admin System Health UI',()=>{
  it('renders evidence-backed component groups and all semantic states',()=>{
    expect(page).toContain('System Health')
    expect(page).toContain("['Core','Integrations','Operations']")
    for(const state of ['operational','degraded','incident','disabled','unknown'])expect(page).toContain(state)
    expect(page).toContain('Unknown is shown when Cashly has no trustworthy recent signal')
  })
  it('makes emergency overrides visible but offers no mutation control',()=>{
    expect(page).toContain('Hard emergency override effective')
    expect(page).toContain('Normal System Controls cannot edit it')
    expect(page).not.toContain('EMERGENCY_ENABLE_')
  })
  it('uses responsive dark Admin design tokens',()=>{
    expect(styles).toContain('.system-health-panel')
    expect(styles).toContain('var(--admin-text)')
    expect(styles).toContain('@media(max-width:640px)')
  })
})
