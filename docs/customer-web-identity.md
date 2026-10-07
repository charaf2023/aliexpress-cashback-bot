# Cashly customer web identity foundation

`public.users.id` remains the canonical Cashly customer identifier and the owner referenced by claims, orders through claims, cashback, withdrawals, support, and notifications. Telegram and Google are external identities attached to that same row; they are not separate customer accounts.

## Telegram OIDC flow

The launch login provider is Telegram OpenID Connect using Authorization Code Flow with PKCE S256 and scopes `openid profile`. Phone and bot-write scopes are not requested.

Routes implemented by bot/main are:

- `GET /auth/telegram/start`
- `GET /auth/telegram/callback`
- `POST /auth/logout`
- `GET /api/me`

The start route creates a ten-minute, one-use database flow containing only SHA-256 hashes of state, nonce, and PKCE verifier. The raw verifier exists only in a Secure, HttpOnly, `SameSite=Lax`, `__Host-` cookie. The callback atomically consumes the flow before exchanging the authorization code. Telegram ID tokens are verified against Telegram JWKS with RS256, exact issuer and audience, expiration, issued-at, and nonce checks. Signed OIDC `profile.id` links to the immutable Bot API user ID; OIDC `sub` is stored as the provider subject.

Conflicting subject, signed Telegram ID, legacy Telegram locator, or identity ownership fails closed. PostgreSQL uniqueness and an advisory transaction lock prevent concurrent first login from creating duplicate users or identities.

## Sessions and request protection

Web sessions use a random opaque token in a Secure, HttpOnly, `SameSite=Lax`, host-scoped cookie. Only its SHA-256 hash is stored in PostgreSQL. Login always creates a new session and revokes a presented prior session. Sessions expire after 30 days and logout revokes them.

A separate Secure, `SameSite=Strict`, host-scoped CSRF cookie is matched against `X-CSRF-Token` and the session's stored hash. State-changing customer routes must additionally require the exact configured Origin and `application/json`. Credentialed wildcard CORS is not enabled. Login return paths are internal paths only; absolute, protocol-relative, backslash, control-character, and oversized values are replaced with `/`.

Expired flow/session cleanup is bounded to 25 rows and runs only during login requests. There is no authentication cron, polling loop, or new Neon wake cadence.

`GET /api/me` returns only `{ "authenticated": true, "locale": "ar|en|fr" }`. It does not expose the internal user ID, Telegram numeric ID, provider subject, tokens, payout data, or financial internals.

## Required production configuration

The canonical production application origin is `https://cash-ly.com`. Public
pages, `/app`, `/api/*`, and `/auth/*` stay on this one HTTPS hostname so the
host-only `__Host-` session model remains valid. `www.cash-ly.com` must only
redirect permanently to the apex and must not serve an authenticated app.

Do not deploy the web authentication routes until the website origin exists and the following bindings are configured:

- `CASHLY_WEB_ORIGIN`: exact HTTPS origin, with no path
- `TELEGRAM_OIDC_CLIENT_ID`: Client ID issued by BotFather
- `TELEGRAM_OIDC_CLIENT_SECRET`: Client Secret issued by BotFather
- `TELEGRAM_OIDC_CALLBACK_URL`: exact same-origin HTTPS callback ending in `/auth/telegram/callback`
- `GOOGLE_OIDC_CLIENT_ID`: Google OAuth Web application client ID
- `GOOGLE_OIDC_CLIENT_SECRET`: Google OAuth Web application client secret
- `GOOGLE_OIDC_CALLBACK_URL`: exact same-origin HTTPS callback ending in `/auth/google/callback`

No values belong in Git. `DATABASE_URL` remains the existing database binding.

Reviewed production values:

- `CASHLY_WEB_ORIGIN=https://cash-ly.com`
- `TELEGRAM_OIDC_CALLBACK_URL=https://cash-ly.com/auth/telegram/callback`
- `GOOGLE_OIDC_CALLBACK_URL=https://cash-ly.com/auth/google/callback`

The client IDs and secrets remain operator-supplied production configuration.
Build the Website with `VITE_TELEGRAM_LOGIN_ENABLED=true` and
`VITE_GOOGLE_LOGIN_ENABLED=true` only after both live provider configurations
have been validated.

In the BotFather mini app:

1. Select `@AliCashbackDZBot`.
2. Open **Login Widget**.
3. Register the exact Cashly website HTTPS origin.
4. Register the exact callback: `https://cash-ly.com/auth/telegram/callback`.
5. Store the displayed Client ID and Client Secret in the Worker secret/configuration system.
6. Keep the signing algorithm at RS256 for this implementation.
7. Do not enable or request phone or write access.

After configuration, validate login, callback, `/api/me`, logout, invalid-state rejection, Access separation from the Admin hostname, and absence of tokens in logs before production deployment.

## Existing customer backfill

Migration 0049 creates one Telegram identity locator for every existing user using the already authoritative `users.telegram_user_id`. Its OIDC subject remains null until Telegram signs that subject during the customer's first web login. The login resolver fills it on the same existing identity and user. Existing financial foreign keys are unchanged.

New Telegram-authenticated web customers are created through the same `public.users` model with Arabic locale and one linked Telegram identity. A repeated or concurrent login resolves to that same row.

## Google OIDC and cross-provider linking

Google uses Authorization Code Flow, PKCE S256, state, nonce, RS256/JWKS verification, issuer/audience/time checks, and scopes `openid email profile`. Only Google's stable verified `sub` is identity authority. Email, name, photo, locale, browser state, and Telegram username are never automatic linking authority.

An unknown provider identity is kept in a ten-minute, hash-only pending record. Cashly does not create a user until the customer explicitly chooses a new account. Choosing an existing account starts real OIDC proof for the other provider; the transaction links both verified identities to the already existing canonical user. If the identities resolve to different users, linking fails closed and no orders, cashback, withdrawals, support, country, or locale move.

Google-only users are valid canonical customers. A new account created from either provider enters the same explicit destination-country onboarding. Provider unlinking is deferred so a customer cannot accidentally remove their only login method.

See `docs/google-oidc-activation.md` for the operator-controlled Google Cloud setup.

## Future providers and bot handoff

`customer_identities.provider` supports additional verified providers, but Apple, email authentication, and automatic account merging are deliberately not implemented. Adding a provider requires its own verified-subject resolver and an explicit account-linking policy; names, email similarity, usernames, phone numbers, and browser data must never trigger automatic merges.

Bot-to-web one-tap handoff is deferred to Phase 3J.1F. Its integration point is the same session-creation service after a high-entropy, user-bound, single-use, very short-lived handoff code is atomically consumed. Only a hash may be persisted, the code must carry no financial authority, and successful exchange must redirect immediately to a clean URL. Permanent login links are forbidden.
