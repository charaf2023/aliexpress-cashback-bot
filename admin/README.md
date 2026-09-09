# Read-only admin application

This directory contains the separate `aliexpress-cashback-admin` Worker and
its React/Vite static application. Production-data API routes are read-only and
validate the Cloudflare Access JWT in addition to the edge Access policy.

Required Worker bindings must be configured on the admin Worker, never in the
frontend bundle:

- `DATABASE_URL` (encrypted Worker secret)
- `CF_ACCESS_TEAM_DOMAIN` (encrypted Worker secret or protected configuration)
- `CF_ACCESS_AUD` (encrypted Worker secret or protected configuration)

Configure each value with `npx.cmd wrangler secret put <NAME> --config
admin/wrangler.jsonc`. Do not deploy production-data routes until the Access
application is confirmed and all three bindings exist. The application contains
no database mutations or action controls in Phase 3A.2.
