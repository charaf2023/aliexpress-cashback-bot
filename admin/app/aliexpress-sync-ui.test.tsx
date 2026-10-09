import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Admin AliExpress synchronization action', () => {
  const action = readFileSync('admin/app/AliExpressSyncAction.tsx', 'utf8')
  const operations = readFileSync('admin/app/OperationsPage.tsx', 'utf8')

  it('is shown only for the server-authorized Operations capability', () => {
    expect(operations).toContain('<AliExpressSyncAction canSync={data.canSync}')
    expect(action).toContain('if(!canSync)return null')
  })

  it('requires a reason and explicit non-financial confirmation', () => {
    expect(action).toContain('normalized.length<3||normalized.length>500||!confirmed')
    expect(action).toContain('I confirm this will query AliExpress and reconcile current provider-backed order states.')
    expect(action).toContain('It will not manually create cashback or override financial states.')
  })

  it('uses the protected Admin endpoint once and reports an existing synchronization safely', () => {
    expect(action).toContain("adminSensitivePost<SyncResponse>('/api/admin/actions/provider/sync'")
    expect(action).toContain("caught.code==='already_running'")
    expect(action).toContain('Synchronization is already running.')
    expect(action).not.toMatch(/ALIEXPRESS_APP_SECRET|DATABASE_URL|fetch\(/)
  })
})
