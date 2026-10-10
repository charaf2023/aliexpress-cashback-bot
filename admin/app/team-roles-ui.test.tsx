import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync('admin/app/TeamRolesPage.tsx', 'utf8')
const app = readFileSync('admin/app/AdminApp.tsx', 'utf8')
const styles = readFileSync('admin/app/styles.css', 'utf8')

describe('Admin Team & Roles UI', () => {
  it('provides the Owner management destination and all five roles', () => {
    expect(app).toContain("path:'/team'")
    expect(app).toContain('path="/team"')
    for (const label of ['Owner', 'Finance', 'Operations', 'Support', 'Read-only']) expect(page).toContain(label)
  })

  it('clearly separates Access authentication from Cashly authorization', () => {
    expect(page).toContain('Cloudflare Access')
    expect(page).toContain('Cashly role')
    expect(page).toContain('must also be permitted by Cloudflare Access')
    expect(page).toContain('Waiting for first authorized Cloudflare Access sign-in')
    expect(app).toContain('You are authenticated but are not authorized for Cashly Admin.')
  })

  it('requires reason and confirmation for changes and exposes history', () => {
    expect(page).toContain('reason')
    expect(page).toContain('confirmed:true')
    expect(page).toContain('changes your own Owner access')
    expect(page).toContain('Change role')
    expect(page).toContain('Disable access')
    expect(page).toContain('Restore access')
    expect(page).toContain('Revoke pending')
    expect(page).toContain('History')
  })

  it('uses the established dark surfaces and semantic role/state badges', () => {
    expect(styles).toMatch(/\.team-member-card[^}]*background:linear-gradient\([^}]*var\(--admin-card\)/s)
    for (const token of ['role-owner', 'role-finance', 'role-operations', 'role-support', 'role-read_only', 'state-pending', 'state-disabled']) {
      expect(styles).toContain(`.${token}`)
    }
  })
})
