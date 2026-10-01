# Secure admin application

This directory contains the separate `aliexpress-cashback-admin` Worker and
its React/Vite static application. Production-data GET routes use the
`DATABASE_URL` read connection and validate the Cloudflare Access JWT in
addition to the edge Access policy.

Guarded notification actions use the separate `ADMIN_ACTIONS_DATABASE_URL`
connection. The login role has no direct application-table DML; it can execute
only explicitly granted `admin_actions_api` SECURITY DEFINER functions.

Current operational actions:

- Retry an eligible failed notification.
- Acknowledge a terminal notification failure after its manual retry is exhausted.

Acknowledgement does not change the outbox delivery state and does not send a
message. No order, cashback, withdrawal, funding, user, or settings mutation
route is enabled.

Required Worker bindings must be configured on the admin Worker, never in the
frontend bundle:

- `DATABASE_URL` (encrypted Worker secret)
- `ADMIN_ACTIONS_DATABASE_URL` (encrypted Worker secret)
- `CF_ACCESS_TEAM_DOMAIN` (encrypted Worker secret or protected configuration)
- `CF_ACCESS_AUD` (encrypted Worker secret or protected configuration)

Optional server-only subject-to-role mappings support deployments whose IdP
identity has no application-role groups. Values are comma-separated, exact
verified Access subjects and should be configured as Worker secrets:

- `ADMIN_FINANCE_SUBJECTS`
- `ADMIN_OPERATIONS_SUBJECTS`
- `ADMIN_SUPPORT_SUBJECTS`
- `ADMIN_READONLY_SUBJECTS`

Existing exact group-name roles remain supported. If group and subject evidence
resolves to different roles, or a subject appears in multiple role mappings,
the actor receives no application role. These values must never be placed in
frontend source or returned by an API.

Configure each value with `npx.cmd wrangler secret put <NAME> --config
admin/wrangler.jsonc`. Never place connection strings or Access configuration
in React/Vite source.
