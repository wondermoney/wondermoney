import { fireEvent, render, screen, within } from '@testing-library/react-native'
import { StyleSheet, Text } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { BesideScreensProvider, COLUMN_MAX_WIDTH, paddedPageColumn, pageColumn } from './content-column'
import { OptionSheet, Sheet } from './sheet'

const mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}))

function setWindow(width: number, height: number) {
  mockWindow.width = width
  mockWindow.height = height
}

const RAIL = 248

describe('content column', () => {
  afterEach(() => setWindow(390, 844))

  it('centres both the inner content and the padded screen up to the shared width', () => {
    expect(pageColumn).toMatchObject({ width: '100%', maxWidth: themeTokens.layout.contentMaxWidth, alignSelf: 'center' })
    expect(paddedPageColumn).toMatchObject({ width: '100%', maxWidth: COLUMN_MAX_WIDTH, alignSelf: 'center' })
    expect(COLUMN_MAX_WIDTH).toBe(themeTokens.layout.contentMaxWidth + 2 * themeTokens.layout.screenPadding)
  })

  const onClose = jest.fn()
  afterEach(() => onClose.mockClear())

  describe.each([
    ['Sheet', () => <Sheet onClose={onClose} testID="panel" title="Filters" visible><Text>Body</Text></Sheet>],
    ['OptionSheet', () => <OptionSheet dismissLabel="Close sort" onClose={onClose} onSelect={() => {}} options={[{ value: 'a', label: 'A' }]} testID="panel" title="Sort" visible />],
  ])('%s panel', (name, Panel) => {
    const panel = () => StyleSheet.flatten(screen.getByTestId('panel').props.style)
    const scrim = () => screen.getByLabelText(name === 'Sheet' ? 'Filters' : 'Close sort')

    it.each([
      ['a phone', 390, 844, 0],
      ['an iPad 13" in portrait, beside the rail', 1032, 1376, RAIL],
      ['an iPad 13" in landscape, beside the rail', 1376, 1032, RAIL],
    ])('dims and closes from anywhere outside the panel on %s, the strips beside it included', async (_, width, height, beside) => {
      setWindow(width, height)
      await render(<BesideScreensProvider width={beside}><Panel /></BesideScreensProvider>)
      // The dismiss target fills the whole window, not only the band above the panel…
      expect(StyleSheet.flatten(scrim().props.style)).toMatchObject({ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 })
      // …inside the full-window scrim that also holds the panel, so whatever the panel leaves uncovered is dimmed.
      let layer = scrim().parent
      while (layer && !StyleSheet.flatten(layer.props.style)?.backgroundColor) layer = layer.parent
      expect(StyleSheet.flatten(layer?.props.style)).toMatchObject({ flex: 1, justifyContent: 'flex-end', backgroundColor: themeTokens.colors.light.scrim })
      expect(within(layer as never).getByTestId('panel')).toBeOnTheScreen()
      await fireEvent.press(scrim())
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it.each([320, 390, 440])('spans a %ipt phone as before', async (width) => {
      setWindow(width, 844)
      await render(<Panel />)
      expect(panel()).toMatchObject({ width: '100%', maxWidth: COLUMN_MAX_WIDTH, alignSelf: 'center' })
      expect(panel().marginLeft).toBeUndefined()
    })

    it('is no wider than the column, centred in the window, over a pushed page on an iPad', async () => {
      setWindow(1376, 1032)
      await render(<Panel />)
      expect(panel()).toMatchObject({ maxWidth: COLUMN_MAX_WIDTH, alignSelf: 'center' })
      expect(panel().marginLeft).toBeUndefined()
    })

    it.each([
      ['portrait', 1032, 1376],
      ['landscape', 1376, 1032],
    ])('lines up with the tab column beside the rail on an iPad 13" in %s', async (_, width, height) => {
      setWindow(width, height)
      await render(<BesideScreensProvider width={RAIL}><Panel /></BesideScreensProvider>)
      // Centred together with its left margin, the panel is centred in the space right of the rail.
      expect(panel()).toMatchObject({ width: Math.min(COLUMN_MAX_WIDTH, width - RAIL), marginLeft: RAIL, alignSelf: 'center' })
    })
  })
})
