import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Platform } from 'react-native'

import { parseAmountInput } from '@/lib/formatters/decimal-input'

import { expressionKeyboard, expressionOrPercentKeyboard } from './expression-keyboard'

describe('the keyboard of a field that takes a sum', () => {
  it('is the digits-and-operators one on iOS', () => {
    expect(expressionKeyboard.keyboardType).toBe('numbers-and-punctuation')
    expect(expressionOrPercentKeyboard.keyboardType).toBe('numbers-and-punctuation')
  })

  it('is the telephone one on Android, which has digits and every operator', () => {
    jest.isolateModules(() => {
      const { Platform: platform } = jest.requireActual<{ Platform: typeof Platform }>('react-native')
      const select = jest.spyOn(platform, 'select').mockImplementation((options) => (options as Record<string, unknown>).android as never)
      const { expressionKeyboard: onAndroid, expressionOrPercentKeyboard: withPercent, signedNumberKeyboard: signed } = jest.requireActual<typeof import('./expression-keyboard')>('./expression-keyboard')
      expect(onAndroid).toEqual({ autoComplete: 'off', keyboardType: 'phone-pad' })
      // A split's line also takes "25%", and the telephone keyboard has no percent sign.
      expect(withPercent).toEqual({ autoComplete: 'off', keyboardType: 'visible-password' })
      // A negative rate ("-15,5") or a typed date: digits, minus and both separators on one page.
      expect(signed).toEqual({ keyboardType: 'numeric' })
      select.mockRestore()
    })
  })

  // Its first page has a full stop and no comma, so the full stop has to work in every language.
  it.each(['en', 'es', 'pt-PT', 'it', 'fr', 'de'])('types amounts %s can read', (locale) => {
    expect(parseAmountInput('12.40', locale, 'EUR')).toBe('12.40')
    expect(parseAmountInput('-5', locale, 'EUR')).toBe('-5')
    expect(parseAmountInput('12.40+3.15', locale, 'EUR')).toBe('15.55')
    expect(parseAmountInput('100/3', locale, 'EUR')).toBe('33.33')
  })

  it('is never asked for by its iOS name, which opens letters on Android', () => {
    const src = resolve(__dirname, '../..')
    const direct = readdirSync(src, { encoding: 'utf8', recursive: true })
      .filter((path) => /\.tsx?$/.test(path) && !path.includes('.test.') && !path.endsWith('expression-keyboard.ts'))
      .filter((path) => readFileSync(join(src, path), 'utf8').includes('numbers-and-punctuation'))
    expect(direct).toEqual([])
  })
})
