import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defaultMethodPresentation, parseManualMethodPresentation } from '../withdrawals/method-presentation'

const {
  findExisting,
  findBlocked,
  findUser,
  setLocale,
  setCountry,
  hasActiveWithdrawal,
  deleteWithdrawalDraft,
  getWithdrawalDraft,
  resetWithdrawalDraft,
  listPaymentMethods,
  checkFeatureControl,
} = vi.hoisted(() => ({
  findExisting: vi.fn(),
  findBlocked: vi.fn(),
  findUser: vi.fn(),
  setLocale: vi.fn(),
  setCountry: vi.fn(),
  hasActiveWithdrawal: vi.fn(),
  deleteWithdrawalDraft: vi.fn(),
  getWithdrawalDraft: vi.fn(),
  resetWithdrawalDraft: vi.fn(),
  listPaymentMethods: vi.fn(),
  checkFeatureControl: vi.fn(),
}))

vi.mock('../feature-controls/service', async () => {
  const actual = await vi.importActual<typeof import('../feature-controls/service')>('../feature-controls/service')
  return { ...actual, checkFeatureControl }
})

describe('manual payout Telegram prompts', () => {
  const presentation = parseManualMethodPresentation({ version: 2,
    name: { ar: 'تحويل يدوي', en: 'Manual payout', fr: 'Paiement manuel' },
    instructions: { ar: 'أدخل البيانات', en: 'Enter details', fr: 'Saisissez les détails' },
    fields: [{ key: 'branch', order: 10, required: false, type: 'select', validation: 'plain_text',
      label: { ar: 'الفرع', en: 'Branch', fr: 'Agence' },
      help: { ar: 'اختر الفرع', en: 'Choose branch', fr: 'Choisissez une agence' },
      options: [{ value: 'north', label: { ar: 'الشمال', en: 'North', fr: 'Nord' } },
        { value: 'south', label: { ar: 'الجنوب', en: 'South', fr: 'Sud' } }] },
    { key: 'accountName', order: 20, required: true, type: 'text', validation: 'plain_text',
      label: { ar: 'الاسم', en: 'Name', fr: 'Nom' },
      help: { ar: 'الاسم الكامل', en: 'Full name', fr: 'Nom complet' } }],
  })
  if (!presentation) throw new Error('Manual presentation fixture must be valid.')
  it.each(['ar', 'en', 'fr'] as const)('uses configured %s fields, options, and optional guidance', locale => {
    const prompt = configuredDestinationPrompt({ presentation }, 'branch', locale)
    expect(prompt).toContain(presentation.fields[0].label[locale])
    expect(prompt).toContain(presentation.fields[0].help[locale])
    expect(prompt).toContain(presentation.fields[0].options?.[0].label[locale])
    expect(prompt).toContain('-')
    expect(configuredDestinationPrompt({ presentation }, 'accountName', locale))
      .not.toContain('send - to skip')
  })
})

vi.mock('../users/service', () => ({
  findTelegramUser: findExisting,
  findBlockedTelegramUser: findBlocked,
  findOrCreateTelegramUser: findUser,
  setTelegramUserLocale: setLocale,
}))
vi.mock('../countries/service', async () => {
  const actual = await vi.importActual<typeof import('../countries/service')>('../countries/service')
  return { ...actual, setCustomerDestination: setCountry }
})
vi.mock('../withdrawals/service', async () => {
  const actual = await vi.importActual<typeof import('../withdrawals/service')>('../withdrawals/service')
  return { ...actual, hasActiveWithdrawalRequest: hasActiveWithdrawal }
})
vi.mock('../withdrawals/drafts', async () => {
  const actual = await vi.importActual<typeof import('../withdrawals/drafts')>('../withdrawals/drafts')
  return {
    ...actual,
    deleteWithdrawalDraft,
    getWithdrawalDraftForUser: getWithdrawalDraft,
    resetWithdrawalAllocationDraft: resetWithdrawalDraft,
  }
})
vi.mock('../withdrawals/payment-methods', async () => {
  const actual = await vi.importActual<typeof import('../withdrawals/payment-methods')>('../withdrawals/payment-methods')
  return { ...actual, listEnabledPaymentMethods: listPaymentMethods }
})

import { configuredDestinationPrompt, handleTelegramUpdate, type TelegramMessageTransport } from './handler'
import { createMainReplyKeyboard } from './customer-ui'
import { t, type CustomerLocale } from '../i18n/customer'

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
  findBlocked.mockReset().mockResolvedValue(null)
  findUser.mockReset().mockResolvedValue({ id: 7, telegramUserId: '42', telegramUsername: 'customer', locale: 'ar', createdAt: new Date() })
  setLocale.mockReset().mockImplementation(async (_id, locale) => ({ id: 7, locale }))
  setCountry.mockReset().mockImplementation(async (_id, code) => ({ code, confirmed: true, confirmedAt: new Date(), providerSupported: true }))
  hasActiveWithdrawal.mockReset().mockResolvedValue(false)
  deleteWithdrawalDraft.mockReset().mockResolvedValue(true)
  getWithdrawalDraft.mockReset().mockResolvedValue({ draft: null, expired: false })
  resetWithdrawalDraft.mockReset()
  listPaymentMethods.mockReset()
  checkFeatureControl.mockReset().mockImplementation(async (featureId: string) => ({
    featureId,
    enabled: true,
    effectiveSource: 'authoritative',
    disabledUntil: null,
    masterOverride: false,
  }))
})

describe('Cashly core Telegram handler UX', () => {
  it('starts in Arabic with the persistent keyboard and verifies only Official membership', async () => {
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'welcome' })
    expect(bot.sendMessage).toHaveBeenCalledWith('42', expect.stringContaining('مرحباً بك في Cashly'), expect.objectContaining({
      replyMarkup: expect.objectContaining({ is_persistent: true, resize_keyboard: true }),
    }))
    expect(bot.getChatMember).toHaveBeenCalledWith('-1001', 42)
    expect(bot.getChatMember).toHaveBeenCalledTimes(1)
    expect(findUser).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), env)
    expect(bot.sendMessage.mock.calls.some(call => String(call[1]).includes('7️⃣'))).toBe(false)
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

  it.each(['ar', 'en', 'fr'] as const)('prompts for an Order ID from the localized %s persistent menu', async (locale) => {
    findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale, createdAt: new Date() })
    const bot = transport()
    await expect(handleTelegramUpdate(message(t(locale, 'keyboard.add_order')), env, bot)).resolves.toMatchObject({ responseType: 'help' })
    expect(bot.sendMessage).toHaveBeenCalledWith('42', t(locale, 'claim.prompt'), expect.objectContaining({
      replyMarkup: expect.objectContaining({ is_persistent: true }),
    }))
  })

  it('submits the exact Order ID for the verified Telegram canonical customer through the shared claim service', async () => {
    findExisting.mockResolvedValue({ id: 71, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    findUser.mockResolvedValue({ id: 71, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    const bot = transport()
    const claim = vi.fn().mockResolvedValue({ claimSuccessful: true, claimCreated: true, result: 'awaiting_order', eligibleSubOrderCount: 0, claimStatus: 'awaiting_order' })
    await expect(handleTelegramUpdate(message('90071992547409931234'), env, bot, undefined, claim)).resolves.toMatchObject({ responseType: 'claim_awaiting_order' })
    expect(claim).toHaveBeenCalledWith('90071992547409931234', 71, env)
    expect(bot.sendMessage.mock.calls.at(-1)?.[1]).toContain('does not guarantee cashback')
  })

  it('blocks Telegram Add Order before the shared claim service when the breaker is disabled', async () => {
    checkFeatureControl.mockResolvedValue({ featureId: 'ORDER_CLAIM_SUBMISSION', enabled: false, effectiveSource: 'authoritative', disabledUntil: null, masterOverride: false })
    findExisting.mockResolvedValue({ id: 71, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    findUser.mockResolvedValue({ id: 71, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    const bot = transport()
    const claim = vi.fn()
    await expect(handleTelegramUpdate(message('90071992547409931234'), env, bot, undefined, claim)).resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(claim).not.toHaveBeenCalled()
    expect(bot.sendMessage.mock.calls.at(-1)?.[1]).toBe(t('en', 'common.feature_unavailable'))
  })

  it('applies the Telegram mutation overlay before the shared Add Order breaker', async () => {
    checkFeatureControl.mockImplementation(async (featureId:string) => ({
      featureId, enabled: featureId !== 'TELEGRAM_CUSTOMER_MUTATIONS', effectiveSource: 'authoritative',
      disabledUntil: null, masterOverride: false,
    }))
    findExisting.mockResolvedValue({ id: 71, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    findUser.mockResolvedValue({ id: 71, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    const claim = vi.fn()
    await expect(handleTelegramUpdate(message('90071992547409931234'), env, transport(), undefined, claim))
      .resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(checkFeatureControl).toHaveBeenCalledWith('TELEGRAM_CUSTOMER_MUTATIONS', env, 'telegram_customer_mutation')
    expect(checkFeatureControl).not.toHaveBeenCalledWith('ORDER_CLAIM_SUBMISSION', expect.anything(), expect.anything())
    expect(claim).not.toHaveBeenCalled()
  })

  it('keeps read-only Telegram commands available when the mutation overlay is disabled', async () => {
    checkFeatureControl.mockImplementation(async (featureId:string) => ({
      featureId, enabled: featureId !== 'TELEGRAM_CUSTOMER_MUTATIONS', effectiveSource: 'authoritative',
      disabledUntil: null, masterOverride: false,
    }))
    findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    await expect(handleTelegramUpdate(message('/menu'), env, transport())).resolves.toMatchObject({ responseType: 'help' })
    expect(checkFeatureControl).not.toHaveBeenCalled()
  })

  it.each(['ar', 'en', 'fr'] as const)('rejects a malformed numeric Order ID with a localized %s error', async (locale) => {
    findExisting.mockResolvedValue({ id: 71, telegramUserId: '42', locale, createdAt: new Date() })
    findUser.mockResolvedValue({ id: 71, telegramUserId: '42', locale, createdAt: new Date() })
    const bot = transport()
    const claim = vi.fn()
    await expect(handleTelegramUpdate(message('12345'), env, bot, undefined, claim)).resolves.toMatchObject({ responseType: 'claim_error' })
    expect(claim).not.toHaveBeenCalled()
    expect(bot.sendMessage.mock.calls.at(-1)?.[1]).toBe(t(locale, 'claim.invalid'))
  })

  it.each(['ar', 'en', 'fr'] as const)('shows one localized Add Order shortcut and tracking warning after %s link generation', async (locale) => {
    findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale, destinationCountryCode: 'DZ', destinationCountryConfirmedAt: new Date(), createdAt: new Date() })
    const bot = transport()
    const generate = vi.fn().mockResolvedValue([{ key: 'standard', label: 'Standard', affiliateUrl: 'https://s.click.aliexpress.com/example' }])
    const record = vi.fn().mockResolvedValue(undefined)
    await expect(handleTelegramUpdate(message('https://www.aliexpress.com/item/1005000000000000.html'), env, bot, generate,
      undefined, undefined, undefined, record)).resolves.toMatchObject({ responseType: 'affiliate_link' })
    expect(record).toHaveBeenCalledWith(7, 'telegram', 1, env)
    const sent = bot.sendMessage.mock.calls.at(-1)
    expect(sent?.[1]).toContain(t(locale, 'shop.found'))
    const buttons = (sent?.[2]?.replyMarkup as { inline_keyboard?: Array<Array<{ text: string; callback_data?: string }>> })?.inline_keyboard?.flat() ?? []
    expect(buttons.filter((button) => button.callback_data)).toEqual([{ text: t(locale, 'claim.shortcut'), callback_data: 'claim:start' }])
  })

  it('blocks Telegram Shop before provider link generation when the breaker is disabled', async () => {
    checkFeatureControl.mockResolvedValue({ featureId: 'SHOP_LINK_GENERATION', enabled: false, effectiveSource: 'authoritative', disabledUntil: null, masterOverride: false })
    findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'en', destinationCountryCode: 'DZ', destinationCountryConfirmedAt: new Date(), createdAt: new Date() })
    const bot = transport()
    const generate = vi.fn()
    await expect(handleTelegramUpdate(message('https://www.aliexpress.com/item/1005000000000000.html'), env, bot, generate)).resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(generate).not.toHaveBeenCalled()
  })

  it.each(['ar', 'en', 'fr'] as const)('keeps localized How It Works first in the %s menu with the five-step provider-authoritative explanation', async (locale) => {
    const keyboard = createMainReplyKeyboard(locale)
    expect(keyboard.keyboard[0]).toEqual([{ text: t(locale, 'keyboard.how') }])
    expect(t(locale, 'help.text')).toContain('5️⃣')
    expect(t(locale, 'help.text')).toMatch(/AliExpress/)
  })

  it.each(['ar', 'en', 'fr'] as const)(
    'shows the %s insufficient-balance withdrawal message without redundant inline navigation',
    async (locale) => {
      findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale, createdAt: new Date() })
      const bot = transport()
      const balance = {
        pendingUsd: '0',
        waitingForFundingUsd: '0',
        availableUsd: '0',
        reservedForWithdrawalUsd: '0',
        paidUsd: '0',
        minimumWithdrawalUsd: '5',
        canRequestWithdrawal: false,
        remainingToMinimumUsd: '5',
        excludedNonUsdItemCount: 0,
      }

      await expect(handleTelegramUpdate(
        message(t(locale, 'keyboard.withdraw')),
        env,
        bot,
        undefined,
        undefined,
        vi.fn().mockResolvedValue(balance),
      )).resolves.toMatchObject({ responseType: 'withdrawal_below_minimum' })

      expect(bot.sendMessage).toHaveBeenCalledOnce()
      const sent = bot.sendMessage.mock.calls[0]
      expect(sent?.[1]).toBe(t(locale, 'withdraw.below_minimum', {
        available: '$0.00',
        minimum: '$5.00',
        remaining: '$5.00',
      }))
      expect(sent?.[2]).toBeUndefined()
      expect(deleteWithdrawalDraft).toHaveBeenCalledWith(7, env)
      expect(resetWithdrawalDraft).not.toHaveBeenCalled()

      const persistentMenu = createMainReplyKeyboard(locale)
      expect(persistentMenu.is_persistent).toBe(true)
      expect(persistentMenu.keyboard.flat().map(button => button.text))
        .toContain(t(locale, 'keyboard.withdraw'))
    },
  )

  it('blocks Telegram withdrawal before balance and withdrawal mutation work', async () => {
    checkFeatureControl.mockResolvedValue({ featureId: 'WITHDRAWAL_SUBMISSION', enabled: false, effectiveSource: 'authoritative', disabledUntil: null, masterOverride: false })
    findExisting.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    const balance = vi.fn()
    const createWithdrawal = vi.fn()
    await expect(handleTelegramUpdate(
      message(t('en', 'keyboard.withdraw')), env, transport(), undefined, undefined, balance, createWithdrawal,
    )).resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(balance).not.toHaveBeenCalled()
    expect(createWithdrawal).not.toHaveBeenCalled()
  })

  it('blocks Telegram destination replacement before reading or mutating replacement state', async () => {
    checkFeatureControl.mockResolvedValue({ featureId: 'PAYOUT_DESTINATION_REPLACEMENT', enabled: false, effectiveSource: 'authoritative', disabledUntil: null, masterOverride: false })
    findExisting.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'en', createdAt: new Date() })
    const bot = transport()
    const update = callback('replace:start:12')
    update.callback_query.from.id = 42000
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(bot.sendMessage.mock.calls.at(-1)?.[1]).toBe(t('en', 'common.feature_unavailable'))
  })

  it.each(['ar', 'en', 'fr'] as const)(
    'keeps the %s eligible withdrawal method and cancel actions intact',
    async (locale: CustomerLocale) => {
      findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale, createdAt: new Date() })
      const bot = transport()
      const balance = {
        pendingUsd: '0',
        waitingForFundingUsd: '0',
        availableUsd: '12.50',
        reservedForWithdrawalUsd: '0',
        paidUsd: '0',
        minimumWithdrawalUsd: '5',
        canRequestWithdrawal: true,
        remainingToMinimumUsd: '0',
        excludedNonUsdItemCount: 0,
      }
      const draft = {
        id: 11,
        userId: 7,
        stage: 'choose_method',
        payoutMethod: null,
        walletNetwork: null,
        walletAddress: null,
        phoneNumber: null,
        mobileOperator: null,
        expectedAmountUsd: '12.50',
        currentPaymentMethodId: null,
        pendingAllocationAmountUsd: null,
        allocationPlan: [],
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }
      resetWithdrawalDraft.mockResolvedValue(draft)
      listPaymentMethods.mockResolvedValue([
        { id: 1, code: 'usdt_wallet', displayName: 'USDT', payoutCurrency: 'USDT', displayOrder: 1, minimumAllocationUsd: '1', maximumAllocationUsd: null, destinationType: 'usdt_wallet', customerInstructions: 'Wallet', presentation: defaultMethodPresentation('usdt_wallet', 'USDT', 'Wallet') },
        { id: 2, code: 'mobile_topup', displayName: 'Mobile top-up', payoutCurrency: 'DZD', displayOrder: 2, minimumAllocationUsd: '1', maximumAllocationUsd: null, destinationType: 'mobile_topup', customerInstructions: 'Phone', presentation: defaultMethodPresentation('mobile_topup', 'Mobile top-up', 'Phone') },
      ])

      await expect(handleTelegramUpdate(
        message(t(locale, 'keyboard.withdraw')),
        env,
        bot,
        undefined,
        undefined,
        vi.fn().mockResolvedValue(balance),
      )).resolves.toMatchObject({ responseType: 'withdrawal_choose_method' })

      expect(resetWithdrawalDraft).toHaveBeenCalledWith(7, '12.50', env)
      expect(bot.sendMessage).toHaveBeenCalledTimes(2)
      const keyboard = bot.sendMessage.mock.calls[1]?.[2]?.replyMarkup as {
        inline_keyboard?: Array<Array<{ text: string; callback_data?: string }>>
      } | undefined
      const actions = keyboard?.inline_keyboard
        ?.flat().map((button) => ({ text: button.text, callback_data: button.callback_data }))
      expect(actions).toEqual([
        { text: defaultMethodPresentation('usdt_wallet', 'USDT', 'Wallet').name[locale], callback_data: 'withdraw:method:1' },
        { text: defaultMethodPresentation('mobile_topup', 'Mobile top-up', 'Phone').name[locale], callback_data: 'withdraw:method:2' },
        { text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' },
      ])
      expect(deleteWithdrawalDraft).not.toHaveBeenCalled()
    },
  )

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

  it('creates a new Telegram account on /start and sends the welcome, seven steps, and menu without Google', async () => {
    findExisting.mockResolvedValue(null)
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'welcome' })
    expect(findUser).toHaveBeenCalledOnce()
    expect(bot.sendMessage.mock.calls[0]?.[1]).toContain('مرحباً بك في Cashly')
    expect(bot.sendMessage.mock.calls[1]?.[1]).toContain('7️⃣')
    expect(bot.sendMessage.mock.calls[1]?.[2]?.replyMarkup).toMatchObject({ is_persistent: true })
    expect(JSON.stringify(bot.sendMessage.mock.calls)).not.toContain('identity:link:google')
    expect(JSON.stringify(bot.sendMessage.mock.calls)).not.toContain('identity:new:telegram')
  })

  it('prompts a new Telegram account for market selection after the guide', async () => {
    findExisting.mockResolvedValue(null)
    findUser.mockResolvedValue({ id: 8, telegramUserId: '42', locale: 'ar', destinationCountryConfirmedAt: null })
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'country_onboarding' })
    expect(findUser).toHaveBeenCalledOnce()
    expect(bot.sendMessage.mock.calls[1]?.[1]).toContain('7️⃣')
    expect(JSON.stringify(bot.sendMessage.mock.calls.at(-1)?.[2])).toContain('country:set:DZ')
  })

  it('denies a blocked Telegram identity without creating a replacement', async () => {
    findExisting.mockResolvedValue(null)
    findBlocked.mockResolvedValue({ id: 7, accountState: 'blocked' })
    const bot = transport()
    await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'account_blocked' })
    expect(findUser).not.toHaveBeenCalled()
    expect(bot.sendMessage.mock.calls[0]?.[1]).toContain('محظور')
  })

  it('answers a failed first-time account creation without exposing database details', async () => {
    findExisting.mockResolvedValue(null)
    findUser.mockRejectedValue(new Error('private database failure'))
    const warning = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const bot = transport()
    try {
      await expect(handleTelegramUpdate(message('/start'), env, bot)).resolves.toMatchObject({ responseType: 'start_error' })
      expect(bot.sendMessage.mock.calls[0]?.[1]).toContain('خطأ مؤقت')
      expect(JSON.stringify(bot.sendMessage.mock.calls)).not.toContain('private database failure')
      expect(JSON.stringify(warning.mock.calls)).not.toContain('private database failure')
    } finally { warning.mockRestore() }
  })

  it('keeps new account creation disabled when the feature control is off', async () => {
    findExisting.mockResolvedValue(null)
    checkFeatureControl.mockResolvedValue({ featureId: 'NEW_ACCOUNT_CREATION', enabled: false,
      effectiveSource: 'authoritative', disabledUntil: null, masterOverride: false })
    await expect(handleTelegramUpdate(message('/start'), env, transport()))
      .resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(findUser).not.toHaveBeenCalled()
  })

  it('uses one guide for first signup and the How-to menu action', async () => {
    const bot = transport()
    await handleTelegramUpdate(message(t('ar', 'keyboard.how')), env, bot)
    expect(bot.sendMessage.mock.calls[0]?.[1]).toBe(t('ar', 'help.text'))
    expect((t('ar', 'help.text').match(/[1-7]️⃣/g) ?? [])).toHaveLength(7)
  })

  it('retires old onboarding callbacks without creating or linking an identity', async () => {
    findExisting.mockResolvedValue(null)
    const bot = transport()
    await expect(handleTelegramUpdate(callback('identity:new:telegram'), env, bot)).resolves.toMatchObject({ responseType: 'start_required' })
    expect(findUser).not.toHaveBeenCalled()
    expect(bot.sendMessage.mock.calls[0]?.[1]).toContain('/start')
  })
})
