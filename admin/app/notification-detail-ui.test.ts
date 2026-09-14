import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('notification detail UI', () => {
  const source = readFileSync(fileURLToPath(new URL('./AdminApp.tsx', import.meta.url)), 'utf8')

  it('registers the direct detail route and renders accurate attempt and eligibility labels', () => {
    expect(source).toContain('path="/notifications/:id"')
    expect(source).toContain('Delivery attempts')
    expect(source).toContain('Automatic retry limit')
    expect(source).toContain('Manual retry available')
    expect(source).toContain('Manual retry already used')
  })

  it('renders sanitized audit history and never references notification payload or destination', () => {
    expect(source).toContain('Admin notification action history')
    expect(source).toContain("'/audit'")
    expect(source).not.toMatch(/notification\.payload|telegramChatId|walletAddress|phoneNumber/i)
  })

  it('refreshes authoritative state after success or conflict', () => {
    expect(source.match(/window\.location\.reload\(\)/g)?.length).toBeGreaterThanOrEqual(2)
    expect(source).toContain('error.status===409')
  })
})
