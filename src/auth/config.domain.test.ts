import { describe, expect, it } from 'vitest'
import { requireCustomerAuthConfig, requireCustomerWebOrigin, requireGoogleAuthConfig } from './config'

const productionOrigin = 'https://cash-ly.com'

describe('Cashly production-domain auth configuration', () => {
  it('accepts the reviewed apex origin and exact provider callbacks', () => {
    expect(requireCustomerWebOrigin({ CASHLY_WEB_ORIGIN: productionOrigin })).toBe(productionOrigin)
    expect(requireGoogleAuthConfig({
      CASHLY_WEB_ORIGIN: productionOrigin,
      GOOGLE_OIDC_CLIENT_ID: 'cashly-prod.apps.googleusercontent.com',
      GOOGLE_OIDC_CLIENT_SECRET: 'operator-supplied-secret',
      GOOGLE_OIDC_CALLBACK_URL: `${productionOrigin}/auth/google/callback`,
    }).callbackUrl).toBe(`${productionOrigin}/auth/google/callback`)
    expect(requireCustomerAuthConfig({
      CASHLY_WEB_ORIGIN: productionOrigin,
      TELEGRAM_OIDC_CLIENT_ID: '123456789',
      TELEGRAM_OIDC_CLIENT_SECRET: 'operator-supplied-secret',
      TELEGRAM_OIDC_CALLBACK_URL: `${productionOrigin}/auth/telegram/callback`,
    }).callbackUrl).toBe(`${productionOrigin}/auth/telegram/callback`)
  })

  it('rejects www as a second callback origin', () => {
    expect(() => requireGoogleAuthConfig({
      CASHLY_WEB_ORIGIN: productionOrigin,
      GOOGLE_OIDC_CLIENT_ID: 'cashly-prod.apps.googleusercontent.com',
      GOOGLE_OIDC_CLIENT_SECRET: 'operator-supplied-secret',
      GOOGLE_OIDC_CALLBACK_URL: 'https://www.cash-ly.com/auth/google/callback',
    })).toThrow('Google OIDC callback URL is invalid.')
    expect(() => requireCustomerAuthConfig({
      CASHLY_WEB_ORIGIN: productionOrigin,
      TELEGRAM_OIDC_CLIENT_ID: '123456789',
      TELEGRAM_OIDC_CLIENT_SECRET: 'operator-supplied-secret',
      TELEGRAM_OIDC_CALLBACK_URL: 'https://www.cash-ly.com/auth/telegram/callback',
    })).toThrow('Telegram OIDC callback URL is invalid.')
  })
})
