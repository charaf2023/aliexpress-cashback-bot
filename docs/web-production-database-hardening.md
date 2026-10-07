# Cashly Web production database hardening

## Main Worker runtime boundary

The public Main Worker must connect as `cashly_runtime`, never as
`neondb_owner`. The role is a dedicated `LOGIN` with `NOSUPERUSER`,
`NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION`, and `NOBYPASSRLS`. It owns no
schema, relation, sequence, or function.

Migration `0053_cashly_runtime_least_privilege.sql` contains only versioned
schema privileges and the hardened customer-withdrawal authority. It deliberately
fails unless the operational role already exists with safe attributes. Provision
the role through an owner-controlled SQL session using a generated high-entropy
password supplied as a secure client variable; never place that password in SQL,
the repository, terminal history, or logs.

The role can read the customer-facing relations needed by Bot/Web/scheduled
jobs; mutate only customer profile/auth/session, claim-intake, drafts,
notification/activity delivery, and support relations; and execute the narrow
identity, reconciliation, scheduled-run, and withdrawal functions. Direct DML
on cashback items, withdrawals, allocations, payout evidence, funding, business
settings, and replacement history is denied.

### Runtime access inventory

| Runtime area | Database authority |
| --- | --- |
| Bot user/account, locale, destination | `users` reads plus narrow insert/update columns; identity rows are insert-only |
| OIDC, sessions, handoffs | Point reads and bounded lifecycle DML on the three dedicated auth tables |
| Claims and provider polling | Claim insert/narrow lifecycle updates; provider-order reconciliation only through `order_reconciliation_api.reconcile_parent_order` |
| Orders, cashback, balances, funding visibility | SELECT only on customer-facing order/cashback/funding relations and the safe current-settings view |
| Withdrawal setup | Draft DML and method reads |
| Withdrawal creation | EXECUTE only on `cashly_runtime_api.create_withdrawal_request`; no runtime-role financial DML or financial sequence use |
| Allocation replacement | Separate `BOT_REPLACEMENT_DATABASE_URL` and `bot_replacement_actions` wrapper execution only |
| Notifications and Activity | Narrow enqueue/delivery columns; no financial rollback authority |
| Support | Reads, narrow ticket/message/outbox insert/update columns, and draft lifecycle DML |
| Scheduled work | Reads above plus EXECUTE on the reconciliation and scheduled-run functions; no new cron or polling authority |

The Admin Worker remains separate: reads use its existing read binding, actions
use `ADMIN_ACTIONS_DATABASE_URL`, and `admin_action_executor` continues to own
fixed-search-path definer routines. Backup/recovery and migration credentials
are operational credentials, not Main Worker bindings.

`BOT_REPLACEMENT_DATABASE_URL` remains separate. Its `bot_replacement_actions`
role retains wrapper execution only. It receives neither direct financial DML
nor successor-allocation sequence access; that sequence remains restricted to
`admin_action_executor`.

## Production cutover

1. Verify the approved source checkpoint and take the retained encrypted
   pre-migration backup at exactly 49 applied migrations.
2. In an owner-controlled database session, create `cashly_runtime` with the
   safe attributes above and a generated password. Do not grant it membership
   in owner/Admin roles.
3. Apply migrations 0049 through 0054 as the migration owner, then apply the
   reviewed `0055_identity_security_definer_ownership.sql` forward repair.
4. Run the post-migration privilege and financial-integrity checks, including a
   direct connection as `cashly_runtime`.
5. Store the runtime connection URI as the Main Worker's encrypted
   `DATABASE_URL` secret. Verify connectivity without displaying it.
6. Deploy the known-good Worker/site and run controlled Bot/Web/cron smoke tests.
7. Retain the owner credential only for controlled migrations, recovery, and
   backups that genuinely require it. It must not remain an application secret.

Rollback is configuration-first: stop on any failed privilege/smoke check,
disable Web login, restore the previous Worker version and previous encrypted
runtime secret if needed, and leave additive migrations in place. Do not
destructively reverse financial schema/data. Telegram and the static public site
can remain available independently of OIDC/Web login.

## Backup migration policy

The minimum supported schema floor is 49. Daily and monthly backups accept 49
or any later migration count. The Web-activation `pre_migration` backup is a
separate one-time baseline gate and must contain exactly 49 migrations before
0049 is applied. The retained artifact must contain only encrypted dump and
manifest files plus checksums, with age headers and SHA-256 verified and all
plaintext removed. An independent encrypted copy is required before activation.

With migrations 0049 through 0055 included, the expected post-activation Drizzle journal count
is 56. Operational creation of the cluster LOGIN role is not a Drizzle migration
and does not increment that count.
