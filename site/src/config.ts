export const publicSiteConfig = {
  telegramLoginEnabled: false,
  telegramAuthStartPath: '/auth/telegram/start',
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
