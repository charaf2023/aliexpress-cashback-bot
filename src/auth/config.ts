import type { DatabaseEnv } from '../db/client'

export interface CustomerAuthEnv extends DatabaseEnv {
  CASHLY_WEB_ORIGIN?: string
  TELEGRAM_OIDC_CLIENT_ID?: string
  TELEGRAM_OIDC_CLIENT_SECRET?: string
  TELEGRAM_OIDC_CALLBACK_URL?: string
  GOOGLE_OIDC_CLIENT_ID?: string
  GOOGLE_OIDC_CLIENT_SECRET?: string
  GOOGLE_OIDC_CALLBACK_URL?: string
}

export type CustomerAuthConfig = {
  webOrigin: string
  callbackUrl: string
  clientId: string
  clientSecret: string
}

export type GoogleAuthConfig = CustomerAuthConfig

export function requireCustomerWebOrigin(env: Pick<CustomerAuthEnv, 'CASHLY_WEB_ORIGIN'>): string {
  const rawOrigin = env.CASHLY_WEB_ORIGIN?.trim()
  if (!rawOrigin) throw new Error('Customer web origin is not configured.')
  let origin: URL
  try { origin = new URL(rawOrigin) } catch { throw new Error('Customer web origin is invalid.') }
  const localDevelopment = origin.hostname === 'localhost' || origin.hostname === '127.0.0.1'
  if ((origin.protocol !== 'https:' && !(localDevelopment && origin.protocol === 'http:'))
    || origin.username || origin.password || origin.pathname !== '/'
    || origin.search || origin.hash || origin.origin !== rawOrigin.replace(/\/$/, '')) {
    throw new Error('Customer web origin is invalid.')
  }
  return origin.origin
}

export function requireCustomerAuthConfig(env: CustomerAuthEnv): CustomerAuthConfig {
  const clientId = env.TELEGRAM_OIDC_CLIENT_ID?.trim()
  const clientSecret = env.TELEGRAM_OIDC_CLIENT_SECRET?.trim()
  const rawCallbackUrl = env.TELEGRAM_OIDC_CALLBACK_URL?.trim()
  if (!clientId || !clientSecret || !rawCallbackUrl) {
    throw new Error('Customer web authentication is not configured.')
  }
  const webOrigin = requireCustomerWebOrigin(env)
  const origin = new URL(webOrigin)
  let callback: URL
  try {
    callback = new URL(rawCallbackUrl)
  } catch {
    throw new Error('Telegram OIDC callback URL is invalid.')
  }
  if (callback.origin !== origin.origin
    || callback.pathname !== '/auth/telegram/callback'
    || callback.username || callback.password || callback.search || callback.hash) {
    throw new Error('Telegram OIDC callback URL is invalid.')
  }
  if (!/^\d{1,32}$/.test(clientId) || clientSecret.length < 16 || clientSecret.length > 512) {
    throw new Error('Telegram OIDC client configuration is invalid.')
  }
  return {
    webOrigin: origin.origin,
    callbackUrl: callback.toString(),
    clientId,
    clientSecret,
  }
}

export const requireTelegramAuthConfig = requireCustomerAuthConfig

export function requireGoogleAuthConfig(env: CustomerAuthEnv): GoogleAuthConfig {
  const clientId = env.GOOGLE_OIDC_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_OIDC_CLIENT_SECRET?.trim()
  const rawCallbackUrl = env.GOOGLE_OIDC_CALLBACK_URL?.trim()
  if (!clientId || !clientSecret || !rawCallbackUrl) {
    throw new Error('Google authentication is not configured.')
  }
  const webOrigin = requireCustomerWebOrigin(env)
  let callback: URL
  try { callback = new URL(rawCallbackUrl) } catch { throw new Error('Google OIDC callback URL is invalid.') }
  if (callback.origin !== webOrigin || callback.pathname !== '/auth/google/callback'
    || callback.username || callback.password || callback.search || callback.hash) {
    throw new Error('Google OIDC callback URL is invalid.')
  }
  if (!/^[A-Za-z0-9._-]{8,255}\.apps\.googleusercontent\.com$/.test(clientId)
    || clientSecret.length < 16 || clientSecret.length > 512) {
    throw new Error('Google OIDC client configuration is invalid.')
  }
  return { webOrigin, callbackUrl: callback.toString(), clientId, clientSecret }
}

export function safeInternalReturnPath(value: string | null | undefined): string {
  if (!value) return '/'
  if (value.length > 1024 || !value.startsWith('/') || value.startsWith('//')
    || value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) {
    return '/'
  }
  return value
}
