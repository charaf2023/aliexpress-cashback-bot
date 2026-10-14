import { describe, expect, it } from 'vitest'
import {
  normalizeCampaignValue,
  normalizeLandingPath,
  normalizeMedium,
  normalizeReferrerHostname,
  normalizeSource,
  normalizeWebAcquisition,
  parseTelegramAcquisitionPayload,
} from './normalization'

describe('acquisition normalization', () => {
  it('normalizes bounded UTM values through controlled taxonomies', () => {
    expect(normalizeWebAcquisition(
      'https://cashly.example/?utm_source=TikTok&utm_medium=paid_social&utm_campaign=Ramadan_2027&utm_content=Hero-A&utm_term=Cashback',
      null,
    )).toEqual({
      entryChannel: 'web', source: 'tiktok', medium: 'paid_social', campaign: 'ramadan_2027',
      content: 'hero-a', term: 'cashback', landingPath: '/', referrerHostname: null,
    })
    expect(normalizeSource('newsletter')).toBe('other')
    expect(normalizeMedium('display')).toBe('other')
  })

  it('rejects malformed, markup, URL and control-bearing campaign values', () => {
    expect(normalizeCampaignValue('a'.repeat(65))).toBeNull()
    expect(normalizeCampaignValue('<script>')).toBeNull()
    expect(normalizeCampaignValue('https://evil.example')).toBeNull()
    expect(normalizeCampaignValue('many words here')).toBeNull()
    expect(normalizeCampaignValue('bad\nvalue')).toBeNull()
    expect(normalizeSource(' tiktok ')).toBeNull()
  })

  it('stores only safe paths and normalized referrer hostnames', () => {
    expect(normalizeLandingPath('/app/orders')).toBe('/app/orders')
    expect(normalizeLandingPath('/app?secret=1')).toBeNull()
    expect(normalizeLandingPath('https://evil.example/app')).toBeNull()
    expect(normalizeLandingPath('//evil.example')).toBeNull()
    expect(normalizeReferrerHostname('https://NEWS.Example/path?private=yes')).toBe('news.example')
    expect(normalizeReferrerHostname('https://cashly.example/private', 'cashly.example')).toBeNull()
  })

  it('infers safe referrer taxonomy without retaining the full URL', () => {
    const touch = normalizeWebAcquisition('https://cashly.example/cashback', 'https://www.google.com/search?q=private')
    expect(touch).toMatchObject({ source: 'google', medium: 'organic', referrerHostname: 'www.google.com' })
    expect(JSON.stringify(touch)).not.toContain('private')
  })

  it('accepts only the strict versioned Telegram campaign payload', () => {
    const valid = [
      'a1-tiktok-paid_social-ramadan_2027',
      'a1-telegram-telegram-ramadan_2027',
      'a1-google-cpc-autumn_sale',
      `a1-instagram-paid_social-${'a'.repeat(32)}`,
    ]
    for (const payload of valid) {
      expect(payload).toMatch(/^[A-Za-z0-9_-]{1,64}$/u)
      expect(parseTelegramAcquisitionPayload(payload)).not.toBeNull()
    }
    expect(parseTelegramAcquisitionPayload(valid[0])).toMatchObject({
      entryChannel: 'telegram', source: 'tiktok', medium: 'paid_social', campaign: 'ramadan_2027',
    })
    for (const invalid of [
      null, '', 'a1.tiktok.paid_social.ramadan_2027',
      'a2-tiktok-paid_social-ramadan', 'a1-unknown-social-ramadan',
      'a1-tiktok-unknown-ramadan', 'a1-tiktok-paid_social-UPPERCASE',
      `a1-tiktok-paid_social-${'a'.repeat(33)}`,
      `a1-tiktok-paid_social-${'a'.repeat(65)}`,
      'a1-tik-tok-social-ramadan', 'a1-tiktok-paid-social-ramadan',
      'a1-tiktok-paid_social-has-hyphen', 'a1-tiktok-paid_social-has.dot',
      'a1-tiktok-paid_social-has space', 'a1-tiktok-paid_social-https://evil',
      'a1-tiktok-paid_social-{"campaign":1}', 'a1-tiktok-paid_social-<tag>',
      'a1-tiktok-paid_social-bad\nvalue', 'a1-tiktok-paid_social',
      'a1-tiktok-paid_social-campaign-extra',
    ]) expect(parseTelegramAcquisitionPayload(invalid)).toBeNull()
  })
})
