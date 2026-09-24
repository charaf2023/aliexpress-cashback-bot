import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('./replacement-bot.ts', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../../drizzle/0028_bot_replacement_ux.sql', import.meta.url), 'utf8')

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
})
