import { describe, expect, it, vi } from 'vitest'
import { checkOfficialChannelMembership, getCashlyChannelLinks } from './membership'

describe('Official-channel membership gate', () => {
  const env = {
    TELEGRAM_OFFICIAL_CHANNEL_ID: '-1001234567890',
    TELEGRAM_OFFICIAL_CHANNEL_USERNAME: '@CashlyOfficialDZ',
    TELEGRAM_ACTIVITY_CHANNEL_USERNAME: '@CashlyActivity',
    TELEGRAM_DEALS_CHANNEL_USERNAME: '@CashlyDeals',
  }

  it.each([
    { status: 'creator' },
    { status: 'administrator' },
    { status: 'member' },
    { status: 'restricted', is_member: true },
  ])('accepts joined Telegram status $status', async (member) => {
    const client = { getChatMember: vi.fn().mockResolvedValue(member) }
    await expect(checkOfficialChannelMembership('42', env, client)).resolves.toEqual({ status: 'member' })
    expect(client.getChatMember).toHaveBeenCalledWith('-1001234567890', '42')
  })

  it.each([
    { status: 'left' },
    { status: 'kicked' },
    { status: 'restricted', is_member: false },
  ])('rejects non-member Telegram status $status', async (member) => {
    const client = { getChatMember: vi.fn().mockResolvedValue(member) }
    await expect(checkOfficialChannelMembership('42', env, client)).resolves.toEqual({ status: 'not_member' })
  })

  it('does not trust an I-joined callback and reports Telegram failures safely', async () => {
    const client = { getChatMember: vi.fn().mockRejectedValue(new Error('secret provider detail')) }
    await expect(checkOfficialChannelMembership('42', env, client)).resolves.toEqual({
      status: 'unavailable',
      category: 'telegram_api',
    })
  })

  it('fails safely when the authoritative numeric Official chat ID is absent', async () => {
    const client = { getChatMember: vi.fn() }
    await expect(checkOfficialChannelMembership('42', {}, client)).resolves.toEqual({
      status: 'unavailable',
      category: 'configuration',
    })
    expect(client.getChatMember).not.toHaveBeenCalled()
  })

  it('never treats Activity or Deals as required channels', () => {
    expect(getCashlyChannelLinks(env)).toEqual({
      official: '@CashlyOfficialDZ',
      activity: '@CashlyActivity',
      deals: '@CashlyDeals',
    })
  })
})
