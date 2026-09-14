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

Configure each value with `npx.cmd wrangler secret put <NAME> --config
admin/wrangler.jsonc`. Never place connection strings or Access configuration
in React/Vite source.
