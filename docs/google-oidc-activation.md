# Google OIDC activation (operator runbook)

This source checkpoint does not activate Google sign-in. Complete these steps only during an explicitly approved Cashly Web production activation.

## Google Cloud setup

The reviewed production values are:

- Cashly origin and authorized JavaScript origin: `https://cash-ly.com`
- Authorized redirect URI: `https://cash-ly.com/auth/google/callback`
- Public Privacy URL: `https://cash-ly.com/privacy`
- Public Terms URL: `https://cash-ly.com/terms`

`www.cash-ly.com` is not an application or callback origin. It may only redirect
permanently to the apex origin.

1. In the operator-controlled Google Cloud project, configure the OAuth consent screen for Cashly.
2. Request only `openid`, `email`, and `profile`.
3. Create an OAuth 2.0 **Web application** client.
4. Add the exact HTTPS Cashly origin as an authorized JavaScript origin.
5. Add exactly `${CASHLY_WEB_ORIGIN}/auth/google/callback` as an authorized redirect URI. It must match `GOOGLE_OIDC_CALLBACK_URL` exactly.
6. Complete Google's required production/brand verification before public activation where the console requires it.
7. Set the operator-controlled support contact, Cashly app name, and approved
   Cashly logo. Do not activate until the legal facts listed in
   `docs/launch-legal-inputs.md` have been completed.

Do not add wildcard redirect URIs, development origins, or arbitrary callback URLs to the production client.

## Cloudflare configuration

Store these as production configuration without committing their values:

- `CASHLY_WEB_ORIGIN`
- `GOOGLE_OIDC_CLIENT_ID`
- `GOOGLE_OIDC_CLIENT_SECRET` (secret)
- `GOOGLE_OIDC_CALLBACK_URL`
- the existing session/auth and database bindings required by Cashly Web

The callback URL must use the same origin as `CASHLY_WEB_ORIGIN` and the exact path `/auth/google/callback`. After configuration, use the guarded deployment/preflight process; never test by placing codes, ID tokens, access tokens, client secrets, pending-link tokens, or Cashly session tokens in logs.

The production values are `CASHLY_WEB_ORIGIN=https://cash-ly.com` and
`GOOGLE_OIDC_CALLBACK_URL=https://cash-ly.com/auth/google/callback`.
Build the production Website with `VITE_GOOGLE_LOGIN_ENABLED=true` only after
the provider configuration and callback have been verified.

## Controlled smoke checks

- Existing linked Google identity signs in to the same canonical Cashly customer.
- Unknown Google identity reaches the existing-account/new-account decision before a customer is created.
- Existing-account selection requires real Telegram proof.
- New-account selection creates one user and enters destination-country onboarding.
- Account settings can connect the second provider only after its real OIDC proof.
- A link conflict fails closed and directs the customer to support.
- Logout revokes the Cashly session; Google tokens are never used as Cashly sessions.

Google email and profile fields are not account-linking authority. Normal linking never moves financial or support records between canonical customers.
