#!/usr/bin/env node
/**
 * Writes src/lib/formatters/currency-names.json: what each app language calls the currencies the
 * API knows, because Hermes has no Intl.DisplayNames. The words are those the web app gets from the
 * browser (apps/web/lib/utils/currency-names.ts). Run it when the API's seeder gains a currency or
 * the app a language, and read the diff: another version of Node can word a name differently.
 *
 *   pnpm --filter @wondermoney/mobile currency-names
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const app = new URL('../', import.meta.url)
const seeder = readFileSync(new URL('../api/src/database/seeders/CurrencySeeder.ts', app), 'utf8')
const codes = [...seeder.matchAll(/\bcode: '([A-Z]{3})'/g)].map(([, code]) => code).sort()
if (codes.length === 0) throw new Error('No currencies found in the API\'s CurrencySeeder.ts.')

const locales = readdirSync(new URL('src/lib/i18n/resources/', app)).map((file) => file.replace('.json', '')).sort()

const names = Object.fromEntries(locales.map((locale) => {
  const display = new Intl.DisplayNames(locale, { type: 'currency', fallback: 'none' })
  return [locale, Object.fromEntries(codes.map((code) => {
    const name = display.of(code)
    // A list entry, where Portuguese and Spanish would otherwise start in lower case.
    // null: the language has no name for it, and the app shows the API's.
    return [code, name ? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) : null]
  }))]
}))

writeFileSync(new URL('src/lib/formatters/currency-names.json', app), `${JSON.stringify(names, null, 2)}\n`)
console.log(`${codes.length} currencies in ${locales.join(', ')} (ICU ${process.versions.icu})`)
