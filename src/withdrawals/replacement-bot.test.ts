import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = readFileSync('src/withdrawals/replacement-bot.ts', 'utf8')
const migration = readFileSync('drizzle/0028_bot_replacement_ux.sql', 'utf8')
const customerWebMigration = readFileSync('drizzle/0051_customer_web_actions.sql', 'utf8')

describe('replacement bot isolation', () => {
  it('uses only the dedicated replacement connection', () => {
    expect(source).toContain('BOT_REPLACEMENT_DATABASE_URL')
    expect(source).not.toContain('env.DATABASE_URL')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION bot_actions_api.confirm_allocation_replacement')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION bot_actions_api.get_replacement_request_for_customer')
  })

  it('keeps direct bot DML and sensitive values out of the boundary', () => {
    expect(migration).toContain('REVOKE ALL ON admin_actions_api.withdrawal_allocation_replacement_drafts')
    expect(migration).toContain('CREATE OR REPLACE FUNCTION bot_actions_api.save_replacement_draft')
    expect(source).not.toMatch(/console\.(log|error).*destination/i)
  })

  it('reuses the dedicated role for owner-scoped Web replacement without exposing allocation IDs', () => {
    expect(source).toContain('listReplacementRequestsForUser')
    expect(source).toContain('confirmReplacementForUser')
    expect(source).toContain('confirm_allocation_replacement_for_customer_id')
    expect(customerWebMigration).toContain('FROM bot_actions_api.confirm_allocation_replacement(')
    expect(customerWebMigration).toContain('RETURNS TABLE(result_code text, resulting_state text)')
  })
})
