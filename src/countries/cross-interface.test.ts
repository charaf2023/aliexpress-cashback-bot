import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Web and Telegram destination-country consistency', () => {
  const telegram = readFileSync('src/telegram/handler.ts', 'utf8')
  const webActions = readFileSync('src/customer-web/actions.ts', 'utf8')
  const countryService = readFileSync('src/countries/service.ts', 'utf8')
  const localeService = readFileSync('src/users/service.ts', 'utf8')
  const activity = readFileSync('src/telegram/public-activity.ts', 'utf8')

  it('uses one canonical user field and the same authoritative affiliate generator', () => {
    expect(countryService).toContain('users.destinationCountryCode')
    expect(countryService).toContain('generateSmartAffiliateOffers(productUrl, env, destination.code)')
    expect(webActions).toContain('createCustomerShoppingOffersForDestination(userId, productUrl, env)')
    expect(telegram).toContain('affiliateLinkGenerator(text, env, destination.code)')
  })

  it('keeps locale and destination mutations independent', () => {
    expect(localeService).toContain('.set({ locale })')
    expect(localeService).not.toContain('destinationCountryCode')
    expect(countryService).toContain('destinationCountryCode: code')
    expect(countryService).not.toMatch(/\.set\(\{[^}]*locale/s)
  })

  it('does not publish the customer preference or introduce polling and cron behavior', () => {
    expect(activity).not.toContain('destinationCountryCode')
    expect(`${telegram}\n${webActions}\n${countryService}`).not.toMatch(/setInterval|scheduled.*country|country.*cron/i)
  })
})
