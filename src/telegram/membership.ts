import type { TelegramChatMember, TelegramId } from './types'

export interface TelegramChannelEnv {
  TELEGRAM_OFFICIAL_CHANNEL_ID?: string
  TELEGRAM_OFFICIAL_CHANNEL_USERNAME?: string
  TELEGRAM_ACTIVITY_CHANNEL_USERNAME?: string
  TELEGRAM_ACTIVITY_CHANNEL_ID?: string
  TELEGRAM_DEALS_CHANNEL_USERNAME?: string
  TELEGRAM_DEALS_CHANNEL_ID?: string
}

export type MembershipCheckResult =
  | { status: 'member' }
  | { status: 'not_member' }
  | { status: 'unavailable'; category: 'configuration' | 'telegram_api' }

export interface TelegramMembershipClient {
  getChatMember(chatId: string, userId: TelegramId): Promise<TelegramChatMember>
}

function configuredValue(value: string | undefined): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

export function getOfficialChannelUsername(env: TelegramChannelEnv): string {
  return configuredValue(env.TELEGRAM_OFFICIAL_CHANNEL_USERNAME) ?? '@CashlyOfficialDZ'
}

export function getCashlyChannelLinks(env: TelegramChannelEnv) {
  return {
    official: getOfficialChannelUsername(env),
    activity: configuredValue(env.TELEGRAM_ACTIVITY_CHANNEL_USERNAME) ?? '@CashlyActivity',
    deals: configuredValue(env.TELEGRAM_DEALS_CHANNEL_USERNAME) ?? '@CashlyDeals',
  }
}

function isJoined(member: TelegramChatMember): boolean {
  if (member.status === 'creator' || member.status === 'administrator' || member.status === 'member') {
    return true
  }
  return member.status === 'restricted' && member.is_member === true
}

export async function checkOfficialChannelMembership(
  telegramUserId: TelegramId,
  env: TelegramChannelEnv,
  client: TelegramMembershipClient,
): Promise<MembershipCheckResult> {
  const channelId = configuredValue(env.TELEGRAM_OFFICIAL_CHANNEL_ID)
  if (!channelId) return { status: 'unavailable', category: 'configuration' }

  try {
    const member = await client.getChatMember(channelId, telegramUserId)
    return isJoined(member) ? { status: 'member' } : { status: 'not_member' }
  } catch {
    return { status: 'unavailable', category: 'telegram_api' }
  }
}
