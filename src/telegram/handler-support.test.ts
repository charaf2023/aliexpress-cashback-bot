import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  saveDraft: vi.fn(),
  cancelDraft: vi.fn(),
  state: vi.fn(),
  recordCustomer: vi.fn(),
  recordStaff: vi.fn(),
  closeTicket: vi.fn(),
  deliver: vi.fn(),
  checkFeatureControl: vi.fn(),
}))

vi.mock('../feature-controls/service', async () => {
  const actual = await vi.importActual<typeof import('../feature-controls/service')>('../feature-controls/service')
  return { ...actual, checkFeatureControl: mocks.checkFeatureControl }
})

vi.mock('../users/service', () => ({
  findTelegramUser: mocks.findUser,
  findBlockedTelegramUser: vi.fn().mockResolvedValue(null),
  findOrCreateTelegramUser: mocks.findUser,
  setTelegramUserLocale: vi.fn(),
}))
vi.mock('../support/service', () => ({
  saveSupportDraft: mocks.saveDraft,
  cancelSupportDraft: mocks.cancelDraft,
  getSupportConversationState: mocks.state,
  recordCustomerSupportMessage: mocks.recordCustomer,
  recordStaffSupportMessage: mocks.recordStaff,
  closeSupportTicket: mocks.closeTicket,
  deliverSupportOutbox: mocks.deliver,
  isSupportCategory: (value: string) => ['order', 'cashback', 'withdrawal', 'other'].includes(value),
  isSupportStaff: (member: { status: string }) => member.status === 'creator' || member.status === 'administrator',
}))

import { handleTelegramUpdate, type TelegramMessageTransport } from './handler'

const env = {
  DATABASE_URL: 'unused',
  TELEGRAM_OFFICIAL_CHANNEL_ID: '-1001',
  TELEGRAM_OFFICIAL_CHANNEL_USERNAME: '@CashlyOfficialDZ',
  TELEGRAM_ACTIVITY_CHANNEL_USERNAME: '@CashlyActivity',
  TELEGRAM_DEALS_CHANNEL_USERNAME: '@CashlyDeals',
  TELEGRAM_SUPPORT_CHAT_ID: '-100456',
  TELEGRAM_ADMIN_USER_IDS: '70000',
}

function transport(status = 'member') {
  return {
    sendMessage: vi.fn().mockResolvedValue({ message_id: 99, chat: { id: 42, type: 'private' } }),
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    getChatMember: vi.fn().mockResolvedValue({ status }),
  } satisfies TelegramMessageTransport
}

beforeEach(() => {
  Object.values(mocks).forEach(mock => mock.mockReset())
  mocks.findUser.mockResolvedValue({ id: 7, telegramUserId: '42', locale: 'ar', createdAt: new Date() })
  mocks.state.mockResolvedValue({ hasDraft: false, activeTicketId: null, waitingCustomer: false })
  mocks.deliver.mockResolvedValue({ sent: 1, manualReview: 0 })
  mocks.checkFeatureControl.mockResolvedValue({ enabled: true })
})

describe('Cashly support Telegram routing', () => {
  it('starts a localized support draft without creating a ticket', async () => {
    const bot = transport()
    const update = {
      update_id: 1,
      callback_query: {
        id: 'callback', from: { id: 42 }, data: 'support:preview:order',
        message: { message_id: 2, chat: { id: 42, type: 'private' }, text: 'Support' },
      },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'support_prompt' })
    expect(mocks.saveDraft).toHaveBeenCalledWith(7, 'order', env)
    expect(mocks.recordCustomer).not.toHaveBeenCalled()
  })

  it('blocks a disabled ticket-creation path before draft, ticket, or outbox mutation', async () => {
    mocks.checkFeatureControl.mockResolvedValue({ enabled: false })
    const bot = transport()
    const update = {
      update_id: 1,
      callback_query: {
        id: 'callback', from: { id: 42 }, data: 'support:preview:order',
        message: { message_id: 2, chat: { id: 42, type: 'private' }, text: 'Support' },
      },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(mocks.saveDraft).not.toHaveBeenCalled()
    expect(mocks.recordCustomer).not.toHaveBeenCalled()
    expect(mocks.deliver).not.toHaveBeenCalled()
  })

  it('persists one customer message and uses its Telegram message ID for replay safety', async () => {
    mocks.state.mockResolvedValue({ hasDraft: true, activeTicketId: null, waitingCustomer: false })
    mocks.recordCustomer.mockResolvedValue({ ticketId: 1042, created: true, recorded: true })
    const bot = transport()
    const update = {
      update_id: 2,
      message: { message_id: 81, chat: { id: 42, type: 'private' }, from: { id: 42 }, text: 'My order needs help' },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'support_message' })
    expect(mocks.recordCustomer).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, sourceMessageId: 81, body: 'My order needs help',
    }), env)
    expect(mocks.deliver).toHaveBeenCalledWith(env, 5)
  })

  it('routes another customer message to any active ticket, including waiting for staff', async () => {
    mocks.state.mockResolvedValue({ hasDraft: false, activeTicketId: 1042, waitingCustomer: false })
    mocks.recordCustomer.mockResolvedValue({ ticketId: 1042, created: false, recorded: true })
    const bot = transport()
    const update = {
      update_id: 22,
      message: { message_id: 82, chat: { id: 42, type: 'private' }, from: { id: 42 }, text: 'One more detail' },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'support_message' })
    expect(mocks.recordCustomer).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, sourceMessageId: 82, body: 'One more detail',
    }), env)
  })

  it('blocks a disabled support reply before reply and outbox mutation', async () => {
    mocks.state.mockResolvedValue({ hasDraft: false, activeTicketId: 1042, waitingCustomer: false })
    mocks.checkFeatureControl.mockImplementation(async (featureId: string) => ({
      enabled: featureId !== 'SUPPORT_REPLIES',
    }))
    const bot = transport()
    const update = {
      update_id: 22,
      message: { message_id: 82, chat: { id: 42, type: 'private' }, from: { id: 42 }, text: 'One more detail' },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'feature_disabled' })
    expect(mocks.recordCustomer).not.toHaveBeenCalled()
    expect(mocks.deliver).not.toHaveBeenCalled()
  })

  it('accepts a staff reply only from the configured topic and Telegram administrator', async () => {
    mocks.recordStaff.mockResolvedValue({ ticketId: 1042, recorded: true })
    const bot = transport('administrator')
    const update = {
      update_id: 3,
      message: {
        message_id: 92, message_thread_id: 501, is_topic_message: true,
        chat: { id: -100456, type: 'supergroup' }, from: { id: 70000 }, text: 'Safe staff reply',
      },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'support_staff_reply' })
    expect(bot.getChatMember).toHaveBeenCalledWith('-100456', 70000)
    expect(mocks.recordStaff).toHaveBeenCalledWith({ topicThreadId: 501, sourceMessageId: 92, body: 'Safe staff reply', operatorReference: 'telegram:70000' }, env)
  })

  it('rejects a Telegram chat administrator who is not explicitly allowlisted', async () => {
    const bot = transport('administrator')
    const update = {
      update_id: 31,
      message: {
        message_id: 93, message_thread_id: 501, is_topic_message: true,
        chat: { id: -100456, type: 'supergroup' }, from: { id: 70100 }, text: 'Unauthorized staff reply',
      },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ handled: false })
    expect(mocks.recordStaff).not.toHaveBeenCalled()
  })

  it('rejects non-staff and a different supergroup without cross-ticket relay', async () => {
    const member = transport('member')
    const configured = {
      update_id: 4,
      message: { message_id: 1, message_thread_id: 501, chat: { id: -100456, type: 'supergroup' }, from: { id: 70100 }, text: 'not staff' },
    }
    await expect(handleTelegramUpdate(configured, env, member)).resolves.toMatchObject({ handled: false })
    const other = transport('administrator')
    const wrongGroup = {
      update_id: 5,
      message: { message_id: 2, message_thread_id: 501, chat: { id: -100999, type: 'supergroup' }, from: { id: 70000 }, text: 'wrong group' },
    }
    await expect(handleTelegramUpdate(wrongGroup, env, other)).resolves.toMatchObject({ handled: false })
    expect(mocks.recordStaff).not.toHaveBeenCalled()
  })

  it('does not relay from an unmapped topic', async () => {
    mocks.recordStaff.mockResolvedValue(null)
    const bot = transport('administrator')
    const update = {
      update_id: 51,
      message: {
        message_id: 4, message_thread_id: 999, is_topic_message: true,
        chat: { id: -100456, type: 'supergroup' }, from: { id: 70000 }, text: 'wrong topic',
      },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ handled: false })
    expect(mocks.deliver).not.toHaveBeenCalled()
  })

  it('closes only the ticket mapped to the staff topic and queues a customer notice', async () => {
    mocks.closeTicket.mockResolvedValue(1042)
    const bot = transport('creator')
    const update = {
      update_id: 6,
      message: {
        message_id: 93, message_thread_id: 501,
        chat: { id: -100456, type: 'supergroup' }, from: { id: 70000 }, text: '/close',
      },
    }
    await expect(handleTelegramUpdate(update, env, bot)).resolves.toMatchObject({ responseType: 'support_closed' })
    expect(mocks.closeTicket).toHaveBeenCalledWith(501, 93, 'telegram:70000', env)
    expect(mocks.deliver).toHaveBeenCalledWith(env, 3)
  })
})
