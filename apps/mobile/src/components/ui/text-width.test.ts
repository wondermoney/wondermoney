import path from 'node:path'

import { createCanvas, GlobalFonts } from '@napi-rs/canvas'

import { foundationResources } from '@/lib/i18n'

import { longestWordWidth, textWidth } from './text-width'

beforeAll(() => {
  GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), 'GeistTextWidth')
})

const context = createCanvas(1, 1).getContext('2d')
/** The width Geist draws a text in, as a share of the font size. */
const drawn = (text: string, weight: number) => {
  context.font = `${weight} 1000px GeistTextWidth`
  return context.measureText(text).width / 1000
}

const words = (value: unknown): string[] => typeof value === 'string'
  ? value.replace(/\{\{.*?\}\}|<[^>]+>/g, ' ').split(/\s+/).filter(Boolean)
  : Object.values((value ?? {}) as object).flatMap(words)

const names = ['Consulting', 'Lebensmittel', 'CONTINENTE', 'Immobilie', 'Übersicht', 'Alimentação', 'Kindergarten-Gebühr', 'AMAZON*MARKETPLACE', 'Wohnnebenkosten', '31\u00a0de\u00a0dez.\u00a0de\u00a02026', 'Dec\u00a031,\u00a02026', '12.345,67\u00a0€']

describe.each([['bodyStrong', 14, 500], ['meta', 14, 400], ['section', 18, 600]] as const)('the width of a text in %s', (variant, fontSize, weight) => {
  it.each(names)('is what %s needs and little more', (name) => {
    const width = textWidth(name, variant)
    expect(width).toBeGreaterThanOrEqual(drawn(name, weight) * fontSize)
    expect(width).toBeLessThanOrEqual(drawn(name, weight) * fontSize * 1.09)
  })
})

it('never takes a word of the app for narrower than it is', () => {
  const all = [...new Set(words(foundationResources))].filter((word) => word.length > 2 && /^\p{L}+$/u.test(word))
  expect(all.length).toBeGreaterThan(5000)
  expect(all.filter((word) => drawn(word, 500) * 14 > textWidth(word, 'metaStrong'))).toEqual([])
})

it('takes the longest word, and no more than one letter where a line can break after each', () => {
  expect(longestWordWidth('Acme Consulting', 'metaStrong')).toBe(textWidth('Consulting', 'metaStrong'))
  expect(longestWordWidth('Coca-Cola', 'metaStrong')).toBe(textWidth('Coca-', 'metaStrong'))
  expect(longestWordWidth('东京 株式会社', 'metaStrong')).toBe(textWidth('株', 'metaStrong'))
  expect(longestWordWidth('225.000,00\u00a0€', 'metaStrong')).toBe(textWidth('225.000,00\u00a0€', 'metaStrong'))
})

it('counts the larger size Android draws when it rounds a font size up to whole pixels', () => {
  const pixels = jest.requireActual<typeof import('react-native')>('react-native').PixelRatio.get()
  expect(textWidth('Consulting', 'bodyStrong', 1.353)).toBeGreaterThanOrEqual(drawn('Consulting', 500) * Math.ceil(14 * 1.353 * pixels) / pixels)
})
