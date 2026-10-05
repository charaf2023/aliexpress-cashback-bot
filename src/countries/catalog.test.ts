import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DESTINATION_COUNTRY_CODE,
  DESTINATION_COUNTRIES,
  destinationCountryName,
  getDestinationCountry,
  isProviderSupportedDestinationCountry,
  normalizeDestinationCountryCode,
  providerSupportedCountryCodes,
} from './catalog'

describe('shared destination-country catalog', () => {
  it('keeps Algeria first and default while language remains independent', () => {
    expect(DEFAULT_DESTINATION_COUNTRY_CODE).toBe('DZ')
    expect(DESTINATION_COUNTRIES[0]?.code).toBe('DZ')
    expect(destinationCountryName('FR', 'ar')).toBe('فرنسا')
    expect(destinationCountryName('DZ', 'fr')).toBe('Algérie')
    expect(destinationCountryName('SA', 'en')).toBe('Saudi Arabia')
  })

  it('contains each launch catalog code once and accepts only alpha-2 catalog values', () => {
    expect(DESTINATION_COUNTRIES.map(({ code }) => code)).toEqual([
      'DZ', 'BH', 'KM', 'DJ', 'EG', 'IQ', 'JO', 'KW', 'LB', 'LY', 'MR', 'MA', 'OM', 'PS', 'QA', 'SA', 'SO', 'SD', 'SY', 'TN', 'AE', 'YE',
      'FR', 'DE', 'ES', 'IT', 'PT', 'BE', 'NL', 'PL', 'AT', 'CH', 'SE', 'NO', 'DK', 'IE', 'GB',
    ])
    expect(new Set(DESTINATION_COUNTRIES.map(({ code }) => code)).size).toBe(37)
    expect(normalizeDestinationCountryCode(' fr ')).toBe('FR')
    expect(normalizeDestinationCountryCode('FRA')).toBeNull()
    expect(normalizeDestinationCountryCode('US')).toBeNull()
    expect(getDestinationCountry('FR')?.enabled).toBe(true)
  })

  it('distinguishes configured countries from provider-verified live destinations', () => {
    expect(providerSupportedCountryCodes()).toEqual(DESTINATION_COUNTRIES.map((country) => country.code))
    for (const code of DESTINATION_COUNTRIES.map((country) => country.code)) {
      expect(isProviderSupportedDestinationCountry(code)).toBe(true)
    }
    expect(isProviderSupportedDestinationCountry('ZZ')).toBe(false)
  })
})
