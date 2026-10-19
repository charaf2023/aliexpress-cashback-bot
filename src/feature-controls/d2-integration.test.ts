import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const main = readFileSync('src/index.ts', 'utf8')
const telegram = readFileSync('src/telegram/handler.ts', 'utf8')
const google = readFileSync('src/auth/google-http.ts', 'utf8')
const auth = readFileSync('src/auth/http.ts', 'utf8')

describe('Control Center D2 enforcement wiring', () => {
  it.each([
    ['*/30 * * * *', "cron === '*/30 * * * *' ? 'SCHEDULED_PAYMENT_DISCOVERY'"],
    ['7 */3 * * *', "cron === '7 */3 * * *' ? 'SCHEDULED_LIFECYCLE_SYNC'"],
    ['23 3 * * *', ": 'SCHEDULED_INVALID_RECONCILIATION'"],
  ])('maps %s to its scheduled control before provider lease acquisition', (_cron, mapping) => {
    expect(main).toContain(mapping)
    expect(main.indexOf("checkFeatureControl(featureId, env, 'scheduled_provider_sync')"))
      .toBeLessThan(main.indexOf('runLockedScheduledOrderJob(cron'))
  })

  it('records deliberate breaker and lease skips without adding another cron', () => {
    expect(main).toContain("'skipped_disabled'")
    expect(main).toContain("'lease_busy'")
    expect(main).toContain("event: 'scheduled_job_skipped_by_breaker'")
  })

  it('keeps callbacks distinct from sign-in starts and applies the Telegram channel overlay', () => {
    expect(google).toContain("checkFeatureControl('GOOGLE_SIGN_IN'")
    expect(auth).toContain("checkFeatureControl('TELEGRAM_SIGN_IN'")
    expect(google).toContain("checkFeatureControl('NEW_ACCOUNT_CREATION'")
    expect(google).toContain("checkFeatureControl('IDENTITY_LINKING'")
    expect(telegram).toContain("checkFeatureControl('TELEGRAM_CUSTOMER_MUTATIONS'")
  })
})
