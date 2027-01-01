import { PixelRatio } from 'react-native'

import { themeTokens } from '@/theme/tokens'

export type TextRole = keyof typeof themeTokens.typography.scale

/** How wide Geist Medium draws each letter, as a share of the font size, rounded up. */
const LETTERS: readonly (readonly [width: number, letters: string])[] = [
  [0.22, ".,·'’"], [0.26, 'i \u00a0\u202f!'], [0.28, 'I'], [0.3, 'jl()ł'], [0.32, ':;'], [0.4, 'r"'], [0.42, 'ft1-'], [0.5, '/*'],
  [0.54, 's7#'], [0.56, 'vyz'], [0.58, 'aceTZ+?'], [0.6, 'hnouøFLY–'], [0.62, 'bdgkpqxßEJ69…'], [0.64, 'X2348£'], [0.66, 'KPS5&$'],
  [0.7, 'R0ABUV'], [0.74, 'CDGH€'], [0.76, 'NOQ'], [0.82, '%'], [0.84, 'w'], [0.9, 'mM'], [0.94, '—@æ'], [0.98, 'Wœ'],
]
const WIDTH_OF = new Map(LETTERS.flatMap(([width, letters]) => [...letters].map((letter) => [letter, width] as const)))
/** A letter Geist has to borrow from another font, such as a Cyrillic one, or an emoji. */
const otherWidth = (letter: string) => (/\p{Lu}/u.test(letter) ? 0.76 : /\p{L}/u.test(letter) ? 0.66 : 1)
/** Geist SemiBold is this much wider than Medium; lighter weights are narrower. */
const SEMIBOLD = 1.04

const ACCENTS = /\p{M}/gu

/** Where a line can break: the spaces Intl puts inside an amount hold it together as one word. */
const BREAK = /[^\S\u00a0\u202f]+|(?<=[-–—])(?=\p{L})|(?=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}])/u

/**
 * The width a text takes on one line, never less than what is drawn. Android rounds a font size up
 * to whole pixels, so the size is rounded the same way before it is multiplied.
 */
export function textWidth(text: string, variant: TextRole, fontScale = 1): number {
  const { fontSize, fontWeight } = themeTokens.typography.scale[variant]
  const pixels = PixelRatio.get()
  const size = Math.ceil(fontSize * fontScale * pixels) / pixels
  const letters = [...text.normalize('NFD').replace(ACCENTS, '')]
  return letters.reduce((width, letter) => width + (WIDTH_OF.get(letter) ?? otherWidth(letter)), 0) * size * (fontWeight === '600' ? SEMIBOLD : 1)
}

/** The width the longest word of a text needs, so it is never broken inside. */
export const longestWordWidth = (text: string, variant: TextRole, fontScale = 1) =>
  Math.max(...text.split(BREAK).map((word) => textWidth(word, variant, fontScale)))

/** How many lines a text takes in a width, or Infinity when one of its words is wider than that. */
export function linesIn(text: string, variant: TextRole, width: number, fontScale = 1): number {
  const space = textWidth(' ', variant, fontScale)
  let lines = 1
  let used = 0
  for (const word of text.split(BREAK)) {
    const needed = textWidth(word, variant, fontScale)
    if (needed > width) return Infinity
    const beside = used === 0 ? needed : used + space + needed
    if (beside > width) lines += 1
    used = beside > width ? needed : beside
  }
  return lines
}

export const STEP = 0.05

/** The largest text scale, from the person's own down to the normal one, in which every word fits a width and the text these lines. */
export function scaleThatFits(text: string, variant: TextRole, width: number, fontScale: number, lines = Number.MAX_VALUE): number {
  let scale = fontScale
  while (scale > 1 && linesIn(text, variant, width, scale) > lines) scale = Math.max(1, scale - STEP)
  return scale
}
