import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('notification acknowledgement UI', () => {
  const source = readFileSync(fileURLToPath(new URL('./AdminApp.tsx', import.meta.url)), 'utf8')

  it('shows the action only from server-provided acknowledgement eligibility', () => {
    expect(source).toContain('if(!row.acknowledgementEligible) return null')
    expect(source).toContain('Acknowledge failure')
    expect(source).toContain('/acknowledge')
  })

  it('warns that acknowledgement closes retry without changing delivery success', () => {
    expect(source).toContain('prevents further manual retry')
    expect(source).toContain('does not mark delivery as successful')
    expect(source).toContain('acknowledgementReason')
  })

  it('adds a URL-persisted acknowledgement filter and safe action history', () => {
    expect(source).toContain("filter('acknowledgement'")
    expect(source).toContain('Acknowledged failures')
    expect(source).toContain('Admin notification action history')
    expect(source).not.toMatch(/notification\.payload|telegramChatId|walletAddress|phoneNumber/i)
  })
})
