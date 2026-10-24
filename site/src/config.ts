export const publicSiteConfig = {
  turnstileSiteKey: typeof import.meta.env !== 'undefined' ? (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '') : '',
  telegramLoginEnabled: typeof import.meta.env !== 'undefined'
    && import.meta.env.VITE_TELEGRAM_LOGIN_ENABLED === 'true',
  telegramAuthStartPath: '/auth/telegram/start',
  googleLoginEnabled: typeof import.meta.env !== 'undefined'
    && import.meta.env.VITE_GOOGLE_LOGIN_ENABLED === 'true',
  googleAuthStartPath: '/auth/google/start',
  currentMinimumWithdrawalUsd: '5.00',
  links: {
    bot: 'https://t.me/AliCashbackDZBot',
    official: 'https://t.me/CashlyOfficialDZ',
    activity: 'https://t.me/CashlyActivity',
    deals: 'https://t.me/CashlyDeals',
  },
} as const

export function telegramAuthHref(pathAndQuery: string): string {
  const safeReturn = pathAndQuery.startsWith('/') && !pathAndQuery.startsWith('//')
    ? pathAndQuery : '/'
  return `${publicSiteConfig.telegramAuthStartPath}?return_to=${encodeURIComponent(safeReturn)}`
}

export function googleAuthHref(pathAndQuery: string, locale = 'ar'): string {
  const safeReturn = pathAndQuery.startsWith('/') && !pathAndQuery.startsWith('//')
    ? pathAndQuery : '/'
  return `${publicSiteConfig.googleAuthStartPath}?return_to=${encodeURIComponent(safeReturn)}&locale=${encodeURIComponent(locale)}`
}
