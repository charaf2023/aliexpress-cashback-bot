# Google OIDC activation (operator runbook)

This source checkpoint does not activate Google sign-in. Complete these steps only during an explicitly approved Cashly Web production activation.

## Google Cloud setup

1. In the operator-controlled Google Cloud project, configure the OAuth consent screen for Cashly.
2. Request only `openid`, `email`, and `profile`.
3. Create an OAuth 2.0 **Web application** client.
4. Add the exact HTTPS Cashly origin as an authorized JavaScript origin.
5. Add exactly `${CASHLY_WEB_ORIGIN}/auth/google/callback` as an authorized redirect URI. It must match `GOOGLE_OIDC_CALLBACK_URL` exactly.
6. Complete Google's required production/brand verification before public activation where the console requires it.

Do not add wildcard redirect URIs, development origins, or arbitrary callback URLs to the production client.

## Cloudflare configuration

Store these as production configuration without committing their values:

- `CASHLY_WEB_ORIGIN`
- `GOOGLE_OIDC_CLIENT_ID`
- `GOOGLE_OIDC_CLIENT_SECRET` (secret)
- `GOOGLE_OIDC_CALLBACK_URL`
- the existing session/auth and database bindings required by Cashly Web

The callback URL must use the same origin as `CASHLY_WEB_ORIGIN` and the exact path `/auth/google/callback`. After configuration, use the guarded deployment/preflight process; never test by placing codes, ID tokens, access tokens, client secrets, pending-link tokens, or Cashly session tokens in logs.

## Controlled smoke checks

- Existing linked Google identity signs in to the same canonical Cashly customer.
- Unknown Google identity reaches the existing-account/new-account decision before a customer is created.
- Existing-account selection requires real Telegram proof.
- New-account selection creates one user and enters destination-country onboarding.
- Account settings can connect the second provider only after its real OIDC proof.
- A link conflict fails closed and directs the customer to support.
- Logout revokes the Cashly session; Google tokens are never used as Cashly sessions.

Google email and profile fields are not account-linking authority. Normal linking never moves financial or support records between canonical customers.
