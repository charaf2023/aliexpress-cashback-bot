import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const panel = readFileSync('admin/app/SystemControlsPanel.tsx', 'utf8')
const operations = readFileSync('admin/app/OperationsPage.tsx', 'utf8')

describe('Admin System Controls UI', () => {
  it('groups and renders D1 and D2 controls from the authoritative read model', () => {
    expect(operations).toContain('<SystemControlsPanel/>')
    expect(panel).toContain("'Account & Auth','Support','Withdrawals','Telegram','AliExpress','Scheduled AliExpress'")
    expect(panel).toContain("'/api/admin/feature-controls'")
    expect(panel).toContain('Operational')
    expect(panel).toContain('Disabled by read-only mode')
    expect(panel).toContain('State unavailable')
    expect(panel).toContain('Last changed')
    expect(panel).toContain('Changed by')
    expect(panel).toContain('Reason')
    expect(panel).toContain('Version')
    expect(panel).toContain('15 minutes')
    expect(panel).toContain('1 hour')
    expect(panel).toContain('6 hours')
    expect(panel).toContain('Until manually enabled')
    expect(panel).toContain('Automatic re-enable pending')
  })

  it('requires reason and explicit confirmation for both enable and disable', () => {
    expect(panel).toContain('window.prompt')
    expect(panel).toContain('window.confirm')
    expect(panel).toContain('confirmed:true')
    expect(panel).toContain('expectedVersion:control.version')
    expect(panel).toContain('crypto.randomUUID()')
    expect(panel).toContain('Existing business and financial state will remain unchanged.')
  })

  it('shows mutation controls only when the server grants the dedicated capability', () => {
    expect(panel).toContain('data.canManage&&<button')
    expect(panel).toContain('Saved; propagation verification pending.')
  })
})
