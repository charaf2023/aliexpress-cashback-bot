import type { TelegramUser } from '../telegram/types'

export interface TelegramAdminEnv {
  TELEGRAM_ADMIN_USER_IDS?: string
}

const TELEGRAM_USER_ID_PATTERN = /^[1-9]\d{4,19}$/

export function normalizeTelegramUserId(
  value: TelegramUser['id'],
): string | null {
  const normalized = String(value).trim()
  return TELEGRAM_USER_ID_PATTERN.test(normalized) ? normalized : null
}

export function getTelegramAdminUserIds(
  env: TelegramAdminEnv,
): ReadonlySet<string> {
  const configured = env.TELEGRAM_ADMIN_USER_IDS?.trim()
  if (!configured) {
    return new Set()
  }

  return new Set(
    configured
      .split(',')
      .map((value) => value.trim())
      .filter((value) => TELEGRAM_USER_ID_PATTERN.test(value)),
  )
}

export function isTelegramAdmin(
  telegramUserId: TelegramUser['id'],
  env: TelegramAdminEnv,
): boolean {
  const normalized = normalizeTelegramUserId(telegramUserId)
  return (
    normalized !== null && getTelegramAdminUserIds(env).has(normalized)
  )
}
