# AliExpress Cashback Bot API

Minimal Hono API running on Cloudflare Workers.

## Requirements

- Node.js 22 or newer
- npm
- A Cloudflare account for deployment

Because Windows PowerShell may block `npm.ps1`, the commands below use
`npm.cmd`.

## Install dependencies

```powershell
npm.cmd install
```

## Run locally

```powershell
npm.cmd run dev
```

Wrangler serves the Worker at `http://localhost:8787` by default. Stop the
development server with `Ctrl+C`.

Available routes:

- `GET /` returns an API status message.
- `GET /health` returns `{ "status": "ok" }`.

## Type-check

```powershell
npm.cmd run type-check
```

## Local secrets

Store local AliExpress credentials in `.dev.vars`, which is ignored by Git.
`.dev.vars.example` contains safe, empty placeholders that can be committed as
a reference. Fill in `.dev.vars` manually and never commit it.

## Regenerate Cloudflare types

Run this after changing `wrangler.jsonc`, bindings, or compatibility settings:

```powershell
npm.cmd run cf-typegen
```

## Recovery and security operations

The launch recovery runbooks are maintained in:

- `docs/backup-and-restore.md`
- `docs/disaster-recovery.md`
- `docs/security-launch-checklist.md`

Run the safe read-only production integrity and privilege check explicitly:

```powershell
npm.cmd run recovery:check -- --production
```

Without `--production`, the command requires `RECOVERY_DATABASE_URL` and is
intended for an isolated Neon recovery branch. It never prints connection
strings or application row contents.

## Deploy

Authenticate Wrangler with Cloudflare first, then run:

```powershell
npm.cmd run deploy
```

Deployment is not required for local development.
