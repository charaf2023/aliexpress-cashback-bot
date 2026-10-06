import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const { findExisting, findUser, setLocale, setCountry } = vi.hoisted(() => ({
  findExisting: vi.fn(),
  findUser: vi.fn(),
  setLocale: vi.fn(),
  setCountry: vi.fn(),
}))

vi.mock('../users/service', () => ({
  findTelegramUser: findExisting,
  findOrCreateTelegramUser: findUser,
  setTelegramUserLocale: setLocale,
}))
vi.mock('../countries/service', async () => {
  const actual = await vi.importActual<typeof import('../countries/service')>('../countries/service')
  return { ...actual, setCustomerDestination: setCountry }
})

import { handleTelegramUpdate, type TelegramMessageTransport } from './handler'

const env = {
  DATABASE_URL: 'unused',
  TELEGRAM_OFFICIAL_CHANNEL_ID: '-1001',
  TELEGRAM_OFFICIAL_CHANNEL_USERNAME: '@CashlyOfficialDZ',
  TELEGRAM_ACTIVITY_CHANNEL_USERNAME: '@CashlyActivity',
  TELEGRAM_DEALS_CHANNEL_USERNAME: '@CashlyDeals',
}

function message(text: string) {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      chat: { id: 42, type: 'private' },
      from: { id: 42, username: 'customer' },
      text,
    },
  }
}

function callback(data: string) {
  return {
    update_id: 2,
    callback_query: {
      id: 'callback-1',
      from: { id: 42, username: 'customer' },
      message: { message_id: 1, chat: { id: 42, type: 'private' }, text: 'safe' },
      data,
    },
  }
}

function transport(member: unknown = { status: 'member' }) {
  return {
    sendMessage: vi.fn().mockResolvedValue({}),
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    getChatMember: vi.fn().mockResolvedValue(member),
  } satisfies TelegramMessageTransport
}

beforeEach(() => {
  findExisting.mockReset().mockResolvedValue({ id: 7, telegramUserId: '42', telegramUsername: 'customer', locale: 'ar', createdAt: new Date() })
  findUser.mockReset().mockResolvedValue({ id: 7, telegramUserId: '42', telegramUsername: 'customer', locale: 'ar', createdAt: new Date() })
  setLocale.mockReset().mockImplementation(async (_id, locale) => ({ id: 7, locale }))
  setCountry.mockReset().mockImplementation(async (_id, code) => ({ code, confirmed: true, confirmedAt: new Date(), providerSupported: true }))
})

describe('Cashly core Telegram handler UX', () => {
  it('starts in Arabic with the persistent keyboard and verifies only Official membership', async () => {
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'welcome' })
    expect(bot.sendMessage).toHaveBeenCalledWith('42', expect.stringContaining('أهلاً بك في Cashly'), expect.objectContaining({
      replyMarkup: expect.objectContaining({ is_persistent: true, resize_keyboard: true }),
    }))
    expect(bot.getChatMember).toHaveBeenCalledWith('-1001', 42)
    expect(bot.getChatMember).toHaveBeenCalledTimes(1)
  })

  it('shows the Official-only gate to a non-member', async () => {
    const bot = transport({ status: 'left' })
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'membership_required' })
    const gate = bot.sendMessage.mock.calls.at(-1)
    expect(gate?.[1]).toContain('قناة Cashly الرسمية')
    expect(JSON.stringify(gate?.[2])).toContain('CashlyOfficialDZ')
    expect(JSON.stringify(gate?.[2])).not.toContain('CashlyActivity')
    expect(JSON.stringify(gate?.[2])).not.toContain('CashlyDeals')
  })

  it('rechecks Telegram after I joined and does not trust the callback', async () => {
    const bot = transport({ status: 'left' })
    await expect(handleTelegramUpdate(callback('membership:recheck'), env, bot)).resolves.toMatchObject({ responseType: 'membership_required' })
    expect(bot.getChatMember).toHaveBeenCalledOnce()
  })

  it('reports membership API failure without leaking provider details', async () => {
    const bot = transport()
    bot.getChatMember.mockRejectedValue(new Error('private provider response'))
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(handleTelegramUpdate(message('/menu'), env, bot)).resolves.toMatchObject({ responseType: 'membership_unavailable' })
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('telegram_membership_check_failed'))
    expect(warning.mock.calls.flat().join(' ')).not.toContain('private provider response')
    warning.mockRestore()
  })

  it('persists locale switches and immediately refreshes the keyboard', async () => {
    const bot = transport()
    await expect(handleTelegramUpdate(callback('locale:fr'), env, bot)).resolves.toMatchObject({ responseType: 'language' })
    expect(setLocale).toHaveBeenCalledWith(7, 'fr', env)
    expect(bot.sendMessage).toHaveBeenCalledWith('42', expect.stringContaining('français'), expect.objectContaining({
      replyMarkup: expect.objectContaining({ keyboard: expect.arrayContaining([
        expect.arrayContaining([{ text: '📦 Mes commandes' }]),
      ]) }),
    }))
    expect(bot.getChatMember).not.toHaveBeenCalled()
  })

  it('/menu restores the stored-language persistent keyboard', async () => {
    findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    const bot = transport()
    await handleTelegramUpdate(message('/menu'), env, bot)
    expect(bot.sendMessage).toHaveBeenCalledWith('42', expect.stringContaining('Cashly menu'), expect.objectContaining({
      replyMarkup: expect.objectContaining({ keyboard: expect.arrayContaining([
        expect.arrayContaining([{ text: '📦 My Orders' }]),
      ]) }),
    }))
  })

  it('requires only genuinely new customers to confirm the preselected DZ destination', async () => {
    findUser.mockResolvedValue({ id: 8, telegramUserId: '42', locale: 'ar', destinationCountryCode: 'DZ', destinationCountryConfirmedAt: null, createdAt: new Date() })
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'country_onboarding' })
    const prompt = bot.sendMessage.mock.calls.at(-1)
    expect(JSON.stringify(prompt?.[2])).toContain('country:set:DZ')
    expect(bot.getChatMember).not.toHaveBeenCalled()
  })

  it('updates the canonical destination from a sender-bound safe country callback', async () => {
    const bot = transport()
    await expect(handleTelegramUpdate(callback('country:set:FR'), env, bot)).resolves.toMatchObject({ responseType: 'country_changed' })
    expect(setCountry).toHaveBeenCalledWith(7, 'FR', env)
    expect(bot.answerCallbackQuery).toHaveBeenCalledWith('callback-1')
  })

  it('passes the canonical destination to the same Telegram tracking generator', () => {
    const source = readFileSync('src/telegram/handler.ts', 'utf8')
    expect(source).toContain('affiliateLinkGenerator(text, env, destination.code)')
    expect(source).not.toContain("affiliateLinkGenerator(text, env, 'DZ')")
  })

  it('does not create a canonical customer before a new Telegram identity chooses', async () => {
    findExisting.mockResolvedValue(null)
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'identity_onboarding' })
    expect(findUser).not.toHaveBeenCalled()
    expect(JSON.stringify(bot.sendMessage.mock.calls.at(-1)?.[2])).toContain('identity:link:google')
    expect(JSON.stringify(bot.sendMessage.mock.calls.at(-1)?.[2])).toContain('identity:new:telegram')
  })

  it('creates one normal Telegram customer only after the explicit new-account choice', async () => {
    findExisting.mockResolvedValue(null)
    const bot = transport()
    await expect(handleTelegramUpdate(callback('identity:new:telegram'), env, bot)).resolves.toMatchObject({ responseType: 'country_onboarding' })
    expect(findUser).toHaveBeenCalledOnce()
  })
})
