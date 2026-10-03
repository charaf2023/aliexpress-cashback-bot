import { eq } from 'drizzle-orm'
import type { TelegramUser } from '../telegram/types'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { users, type User } from '../db/schema'
import {
  isCustomerLocale,
  type CustomerLocale,
} from '../i18n/customer'

function normalizeTelegramUserId(value: TelegramUser['id']): string {
  const telegramUserId = String(value).trim()

  if (telegramUserId.length === 0) {
    throw new Error('A Telegram user ID is required.')
  }

  return telegramUserId
}

function normalizeUsername(value: string | undefined): string | null {
  if (value === undefined) {
    return null
  }

  const username = value.trim()
  return username.length > 0 ? username : null
}

export async function findOrCreateTelegramUser(
  telegramUser: Pick<TelegramUser, 'id' | 'username'>,
  env: DatabaseEnv,
): Promise<User> {
  const db = createDatabase(env)
  const telegramUserId = normalizeTelegramUserId(telegramUser.id)
  const telegramUsername = normalizeUsername(telegramUser.username)

  if (telegramUsername !== null) {
    const [user] = await db
      .insert(users)
      .values({ telegramUserId, telegramUsername })
      .onConflictDoUpdate({
        target: users.telegramUserId,
        set: { telegramUsername },
      })
      .returning()

    if (user) {
      return user
    }
  } else {
    const [user] = await db
      .insert(users)
      .values({ telegramUserId })
      .onConflictDoNothing({ target: users.telegramUserId })
      .returning()

    if (user) {
      return user
    }
  }

  const [existingUser] = await db
    .select()
    .from(users)
    .where(eq(users.telegramUserId, telegramUserId))
    .limit(1)

  if (!existingUser) {
    throw new Error('Telegram user could not be stored.')
  }

  return existingUser
}

export async function setTelegramUserLocale(
  userId: number,
  locale: CustomerLocale,
  env: DatabaseEnv,
): Promise<User> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !isCustomerLocale(locale)) {
    throw new Error('A valid user and customer locale are required.')
  }
  const db = createDatabase(env)
  const [user] = await db
    .update(users)
    .set({ locale })
    .where(eq(users.id, userId))
    .returning()
  if (!user) throw new Error('Telegram user locale could not be updated.')
  return user
}
