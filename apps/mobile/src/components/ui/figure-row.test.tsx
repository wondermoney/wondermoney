import path from 'node:path'

import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { render } from '@testing-library/react-native'
import { StyleSheet, Text as RNText } from 'react-native'

import { foundationResources } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { DateBlock } from './date-block'
import { longestWordWidth } from './figure-row'
import { ListRow } from './list-row'
import { Section } from './section'

const mockWindow = { width: 360, height: 800, scale: 3, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }))

/** iOS: the largest ordinary text size, and `accessibility-large`. */
const LARGE = [1.353, 2.143]

type Styled = { props: { style?: unknown }; parent: Styled | null }
/** The nearest ancestor whose layout satisfies `is`. */
const around = (node: unknown, is: (style: Record<string, unknown>) => boolean) => {
  for (let at = node as Styled | null; at; at = at.parent) {
    const style = StyleSheet.flatten(at.props.style as never) as Record<string, unknown> | undefined
    if (style && is(style)) return style
  }
  return null
}

const words = (value: unknown): string[] => typeof value === 'string'
  ? value.replace(/\{\{.*?\}\}|<[^>]+>/g, ' ').split(/\s+/).filter(Boolean)
  : Object.values((value ?? {}) as object).flatMap(words)

describe('a name with its figure', () => {
  const row = <ListRow figure={<RNText>1.238.000,00 €</RNText>} figureMeta={<RNText>30. Sept. 2026</RNText>} meta={['Bewertet am 01.01.2026']} title="Bewertung" />

  it('shares one line at the normal text size', async () => {
    mockWindow.fontScale = 1
    const view = await render(row)
    expect(around(view.getByText('1.238.000,00 €'), (style) => 'flexWrap' in style && style.justifyContent === 'space-between')).toBeNull()
    expect(around(view.getByText('Bewertung'), (style) => style.flex === 1)).toMatchObject({ minWidth: 0 })
    expect(view.getByText('Bewertet am 01.01.2026').props.numberOfLines).toBe(1)
  })

  it.each(LARGE)('moves under a name whose longest word has no room beside it, at %d', async (fontScale) => {
    mockWindow.fontScale = fontScale
    const view = await render(row)
    for (const figure of ['1.238.000,00 €', '30. Sept. 2026']) {
      expect(around(view.getByText(figure), (style) => style.marginLeft === 'auto')).toMatchObject({ flexShrink: 1, maxWidth: '100%' })
      expect(around(view.getByText(figure), (style) => style.flexWrap === 'wrap')).toMatchObject({ flexDirection: 'row' })
    }
    // "Bewertung" is 71 points wide at 14, as measured on a phone.
    expect(around(view.getByText('Bewertung'), (style) => typeof style.flexBasis === 'number')!.flexBasis).toBeGreaterThan(71 * fontScale)
    expect(view.getByText('Bewertet am 01.01.2026').props.numberOfLines).toBeUndefined()
  })

  it.each(LARGE)('keeps a section heading whole beside its aside, at %d', async (fontScale) => {
    mockWindow.fontScale = fontScale
    const view = await render(<Section aside="Seit Jahresbeginn" title="Rendite und Risiko">{null}</Section>)
    expect(around(view.getByText('Rendite und Risiko'), (style) => style.flexWrap === 'wrap')).not.toBeNull()
    expect(StyleSheet.flatten(view.getByText('Seit Jahresbeginn').props.style)).toMatchObject({ marginLeft: 'auto', flexShrink: 1 })
  })

  it('never takes a word of the app for narrower than it is', () => {
    GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), 'GeistWords')
    const ctx = createCanvas(400, 100).getContext('2d')
    const { fontSize } = themeTokens.typography.scale.metaStrong
    ctx.font = `500 ${fontSize}px GeistWords`
    const all = [...new Set(words(foundationResources))].filter((word) => word.length > 2 && /^\p{L}+$/u.test(word))
    expect(all.length).toBeGreaterThan(5000)
    expect(all.filter((word) => ctx.measureText(word).width > longestWordWidth(word, 'metaStrong')).map((word) => [word, ctx.measureText(word).width / longestWordWidth(word, 'metaStrong')])).toEqual([])
  })
})

describe('DateBlock', () => {
  const widest = Object.keys(foundationResources).flatMap((locale) => Array.from({ length: 12 }, (_, month) => `${new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(2027, month, 1))} 2027`))

  it.each([1, ...LARGE])('has room for every month and its year, at %d', async (fontScale) => {
    mockWindow.fontScale = fontScale
    const view = await render(<DateBlock date={new Date(2026, 0, 1)} testID="date" withYear />)
    const { width } = StyleSheet.flatten(view.getByTestId('date').props.style) as { width: number }
    const text = view.getByText(/2026/)
    GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), 'GeistWords')
    const ctx = createCanvas(400, 100).getContext('2d')
    ctx.font = `400 ${themeTokens.typography.scale.label.fontSize * Math.min(fontScale, text.props.maxFontSizeMultiplier as number)}px GeistWords`
    expect(widest.filter((label) => ctx.measureText(label).width > width)).toEqual([])
  })

  it('is as wide as before at the normal text size', async () => {
    mockWindow.fontScale = 1
    const view = await render(<><DateBlock date={new Date(2026, 0, 1)} testID="long" withYear /><DateBlock date={new Date(2026, 0, 1)} testID="short" /></>)
    expect(StyleSheet.flatten(view.getByTestId('long').props.style).width).toBe(64)
    expect(StyleSheet.flatten(view.getByTestId('short').props.style).width).toBe(36)
  })
})
