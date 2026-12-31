import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { foundationResources } from '@/lib/i18n'

import { currencyKeywords, currencyLabel, currencyName, currencyOptions } from './currency-name'
import names from './currency-names.json'
import { matchesSearch } from './search-text'

const koruna = { currencyKey: 155, code: 'CZK', description: 'Czech koruna' }

describe('currency names', () => {
  it.each([
    ['en', 'Czech Koruna'],
    ['pt-PT', 'Coroa checa'],
    ['es', 'Corona checa'],
    ['it', 'Corona ceca'],
    ['fr', 'Couronne tchèque'],
    ['de', 'Tschechische Krone'],
  ])('names a currency in %s', (locale, name) => {
    expect(currencyName(koruna, locale)).toBe(name)
    expect(currencyLabel(koruna, locale)).toBe(`CZK · ${name}`)
  })

  it("keeps the server's name for a currency or a language the app has no names for", () => {
    expect(currencyLabel({ code: 'XQZ', description: 'House points' }, 'pt-PT')).toBe('XQZ · House points')
    // Spanish has no name for it, as in the browser.
    expect(currencyLabel({ code: 'XUA', description: 'ADB Unit of Account' }, 'es')).toBe('XUA · ADB Unit of Account')
    expect(currencyLabel(koruna, 'xx')).toBe('CZK · Czech koruna')
    expect(currencyLabel({ code: 'XQZ', description: null }, 'pt-PT')).toBe('XQZ')
  })

  it("is found by its code, its name in the reader's language and its English name", () => {
    const keywords = ['CZK', 'Coroa checa', 'Czech Koruna', 'Czech koruna']
    expect(currencyKeywords(koruna, 'pt-PT')).toEqual(keywords)
    expect(currencyOptions([koruna], 'pt-PT')).toEqual([{ value: 155, label: 'CZK · Coroa checa', keywords }])
  })

  // The API's own names: one with its letters broken, one in other words.
  it.each([
    ['zloty', { code: 'PLN', description: 'Polish zÅ,oty' }],
    ['british pound', { code: 'GBP', description: 'Pound sterling' }],
    ['pound sterling', { code: 'GBP', description: 'Pound sterling' }],
  ])('is found in Portuguese by "%s"', (typed, currency) => {
    expect(matchesSearch(typed, currencyKeywords(currency, 'pt-PT'))).toBe(true)
  })

  // The words are the generator's; this only asks that it was run. A name of null says the language has none.
  it.each(Object.keys(foundationResources))('has an entry in %s for every currency the server knows', (locale) => {
    const seeder = readFileSync(join(__dirname, '../../../../api/src/database/seeders/CurrencySeeder.ts'), 'utf8')
    const codes = [...seeder.matchAll(/\bcode: '([A-Z]{3})'/g)].map(([, code]) => code)
    expect(codes.length).toBe(seeder.match(/em\.create\(Currency,/g)?.length)
    const known = (names as Record<string, Record<string, string | null>>)[locale] ?? {}
    // Missing one? Run `pnpm --filter @wondermoney/mobile currency-names`.
    expect(codes.filter((code) => !(code! in known))).toEqual([])
    expect(Object.values(known).filter((name) => name !== null && !name.trim())).toEqual([])
  })

  it('has the same currencies in every language, each with a name in English', () => {
    expect(Object.keys(names).sort()).toEqual(Object.keys(foundationResources).sort())
    const codes = Object.keys(names.en)
    for (const known of Object.values(names)) expect(Object.keys(known)).toEqual(codes)
    expect(Object.values(names.en)).not.toContain(null)
  })
})
