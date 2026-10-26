import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

function source(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')
}

describe('Phase 3C.5 operational action boundary', () => {
  const worker = source('../worker.ts')
  const actionService = source('./notification-actions.ts')

  it('preserves the notification routes alongside the two guarded withdrawal routes', () => {
    expect(worker.match(/app\.post\(/g)).toHaveLength(47)
    expect(worker).toContain('/api/admin/actions/users/:id/block')
    expect(worker).toContain('/api/admin/actions/users/:id/unblock')
    expect(worker).toContain('/api/admin/actions/users/:id/delete')
    expect(worker).toContain('/api/admin/actions/notifications/:notificationId/retry')
    expect(worker).toContain('/api/admin/actions/notifications/:notificationId/acknowledge')
    expect(worker).toContain('/api/admin/actions/withdrawals/:withdrawalId/start-processing')
    expect(worker).toContain('/api/admin/actions/withdrawals/:withdrawalId/reject')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-usdt')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-mobile')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-manual')
    expect(worker).toContain('/allocations/:allocationId/mark-failed')
    expect(worker).toContain('/api/admin/actions/withdrawal-methods/create')
    expect(worker).toContain('/api/admin/actions/withdrawal-methods/:methodId/update')
    expect(worker).toContain("enabled ? 'enable' : 'disable'")
    expect(worker.match(/actions\/orders\/:orderId\/resync/g)).toHaveLength(1)
    expect(worker).toContain('/api/admin/actions/funding/drafts')
    expect(worker).toContain('/api/admin/actions/funding/:id/confirm')
    expect(worker).toContain('/api/admin/actions/funding/:id/cancel')
  })

  it('does not send Telegram messages or accept sensitive notification fields', () => {
    const combined = worker + actionService
    expect(combined).not.toMatch(/sendMessage|telegramBot|telegramChat|notificationPayload/i)
    expect(actionService).not.toMatch(/walletAddress|phoneNumber|destination/i)
  })

  it('uses only the isolated action database binding for both actions', () => {
    expect(actionService).toContain('createActionDatabase')
    expect(actionService).not.toContain('createDatabase(')
    expect(actionService).not.toContain('DATABASE_URL')
  })
})
