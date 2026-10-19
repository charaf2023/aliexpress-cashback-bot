import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { PAYMENT_DISCOVERY_CRON, LIFECYCLE_SYNC_CRON, INVALID_RECONCILIATION_CRON } from './scheduled'

it('deploys exactly the three approved provider schedules', () => {
  const source = readFileSync('wrangler.jsonc', 'utf8')
  const crons = JSON.parse(source.match(/"crons":\s*(\[[^\]]+\])/)![1])
  expect(crons).toEqual(['*/30 * * * *', '7 */3 * * *', '23 3 * * *'])
  expect(crons).toEqual([PAYMENT_DISCOVERY_CRON, LIFECYCLE_SYNC_CRON, INVALID_RECONCILIATION_CRON])
})
it('preserves manual sync and shared Telegram support delivery', () => {
  const source = readFileSync('src/index.ts', 'utf8')
  expect(source).toContain('async syncNow()')
  expect(source).toContain('deliverSupportOutbox(env)')
  expect(source).toContain('deliverCustomerNotifications(env)')
  expect(source).toContain('deliverPublicActivity(env)')
})
