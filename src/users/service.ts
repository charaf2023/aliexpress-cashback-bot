import { and, eq, isNull, sql } from 'drizzle-orm'
import type { TelegramUser } from '../telegram/types'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { users, type User } from '../db/schema'
import { customerIdentities } from '../db/schema'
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

async function ensureTelegramIdentity(user: User, telegramUserId: string, env: DatabaseEnv): Promise<User> {
  const db = createDatabase(env)
  await db.execute(sql`select cashly_identity_api.attach_identity(
    ${user.id},'telegram',null,${telegramUserId},${user.telegramUsername}
  )`)
  const [identity] = await db.select({ userId: customerIdentities.userId })
    .from(customerIdentities)
    .where(and(
      eq(customerIdentities.provider, 'telegram'),
      eq(customerIdentities.providerUserId, telegramUserId),
    ))
    .limit(1)
  if (!identity || identity.userId !== user.id) {
    throw new Error('Telegram identity conflicts with an existing Cashly user.')
  }
  return user
}

export async function findOrCreateTelegramUser(
  telegramUser: Pick<TelegramUser, 'id' | 'username'>,
  env: DatabaseEnv,
): Promise<User> {
  const db = createDatabase(env)
  const telegramUserId = normalizeTelegramUserId(telegramUser.id)
  const telegramUsername = normalizeUsername(telegramUser.username)

  const [linkedIdentity] = await db.select()
    .from(customerIdentities)
    .innerJoin(users, eq(users.id, customerIdentities.userId))
    .where(and(
      eq(customerIdentities.provider, 'telegram'),
      eq(customerIdentities.providerUserId, telegramUserId),
    ))
    .limit(1)
  if (linkedIdentity) {
    if (linkedIdentity.users.accountClosedAt) throw new Error('Customer account is closed.')
    if (linkedIdentity.users.telegramUserId !== telegramUserId) {
      throw new Error('Telegram identity conflicts with an existing Cashly user.')
    }
    if (telegramUsername !== null && linkedIdentity.users.telegramUsername !== telegramUsername) {
      const [updated] = await db.update(users).set({ telegramUsername })
        .where(eq(users.id, linkedIdentity.users.id)).returning()
      if (!updated) throw new Error('Telegram user could not be updated.')
      return updated
    }
    return linkedIdentity.users
  }

  if (telegramUsername !== null) {
    // Drizzle emits DEFAULT for every omitted users column. The runtime role
    // deliberately cannot INSERT account_state (added in 0075), so specify
    // only its permitted Telegram columns.
    const inserted = await db.execute<{ id: number }>(sql`
      insert into public.users(telegram_user_id, telegram_username)
      values(${telegramUserId}, ${telegramUsername})
      on conflict(telegram_user_id) do update
        set telegram_username=excluded.telegram_username
      returning id
    `)
    const userId = inserted.rows[0]?.id
    if (Number.isSafeInteger(userId) && userId > 0) {
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
      if (user) return ensureTelegramIdentity(user, telegramUserId, env)
    }
  } else {
    const inserted = await db.execute<{ id: number }>(sql`
      insert into public.users(telegram_user_id)
      values(${telegramUserId})
      on conflict(telegram_user_id) do nothing
      returning id
    `)
    const userId = inserted.rows[0]?.id
    if (Number.isSafeInteger(userId) && userId > 0) {
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
      if (user) return ensureTelegramIdentity(user, telegramUserId, env)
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
  if (existingUser.accountClosedAt) throw new Error('Customer account is closed.')

  return ensureTelegramIdentity(existingUser, telegramUserId, env)
}

export async function findTelegramUser(
  telegramUserIdValue: TelegramUser['id'],
  env: DatabaseEnv,
): Promise<User | null> {
  const telegramUserId = normalizeTelegramUserId(telegramUserIdValue)
  const db = createDatabase(env)
  const [linked] = await db.select({ user: users })
    .from(customerIdentities)
    .innerJoin(users, eq(users.id, customerIdentities.userId))
    .where(and(eq(customerIdentities.provider, 'telegram'),
      eq(customerIdentities.providerUserId, telegramUserId)))
    .limit(1)
  if (linked) return linked.user.accountClosedAt ? null : linked.user
  const [legacy] = await db.select().from(users).where(eq(users.telegramUserId, telegramUserId)).limit(1)
  return legacy && !legacy.accountClosedAt ? legacy : null
}

/** A blocked identity stays claimed; a truly deleted identity has been released. */
export async function findBlockedTelegramUser(
  telegramUserIdValue: TelegramUser['id'],
  env: DatabaseEnv,
): Promise<User | null> {
  const telegramUserId = normalizeTelegramUserId(telegramUserIdValue)
  const db = createDatabase(env)
  const [linked] = await db.select({ user: users })
    .from(customerIdentities)
    .innerJoin(users, eq(users.id, customerIdentities.userId))
    .where(and(eq(customerIdentities.provider, 'telegram'),
      eq(customerIdentities.providerUserId, telegramUserId)))
    .limit(1)
  if (linked?.user.accountState === 'blocked') return linked.user
  const [legacy] = await db.select().from(users).where(eq(users.telegramUserId, telegramUserId)).limit(1)
  return legacy?.accountState === 'blocked' ? legacy : null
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
    .where(and(eq(users.id, userId), isNull(users.accountClosedAt)))
    .returning()
  if (!user) throw new Error('Telegram user locale could not be updated.')
  return user
}
