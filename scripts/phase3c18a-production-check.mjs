import fs from 'node:fs'
import { neon } from '@neondatabase/serverless'
const raw = fs.readFileSync('.dev.vars', 'utf8')
const value = raw.match(/^DATABASE_URL\s*=\s*(.+)$/m)?.[1]
if (!value) throw new Error('DATABASE_URL unavailable')
const sql = neon(value.trim().replace(/^['"]|['"]$/g, ''))
const checks = await sql`select
  exists (select 1 from pg_roles where rolname='bot_replacement_actions') as role_exists,
  has_function_privilege('bot_replacement_actions','bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text)','EXECUTE') as confirm_execute,
  has_function_privilege('bot_replacement_actions','bot_actions_api.get_replacement_request_for_customer(integer,text)','EXECUTE') as read_execute,
  has_table_privilege('bot_replacement_actions','public.withdrawal_payout_allocations','INSERT,UPDATE,DELETE,TRUNCATE') as allocation_dml,
  has_table_privilege('bot_replacement_actions','admin_actions_api.withdrawal_allocation_replacement_requests','INSERT,UPDATE,DELETE,TRUNCATE') as request_dml,
  has_table_privilege('bot_replacement_actions','admin_actions_api.withdrawal_allocation_supersessions','INSERT,UPDATE,DELETE,TRUNCATE') as supersession_dml,
  has_table_privilege('bot_replacement_actions','admin_actions_api.withdrawal_allocation_payouts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as payout_access,
  has_table_privilege('bot_replacement_actions','public.cashback_items','INSERT,UPDATE,DELETE,TRUNCATE') as cashback_dml,
  has_function_privilege('public','bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text)','EXECUTE') as public_execute`
const row = checks[0]
for (const [key, result] of Object.entries({
  role_exists: row.role_exists === true,
  confirm_execute: row.confirm_execute === true,
  read_execute: row.read_execute === true,
  direct_allocation_dml_denied: row.allocation_dml === false,
  direct_request_dml_denied: row.request_dml === false,
  direct_supersession_dml_denied: row.supersession_dml === false,
  payout_access_denied: row.payout_access === false,
  cashback_dml_denied: row.cashback_dml === false,
  public_execute_denied: row.public_execute === false,
})) console.log(`${key}=${result}`)
