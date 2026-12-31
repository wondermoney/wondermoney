import { render } from '@testing-library/react-native'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Platform, StyleSheet } from 'react-native'

import { themeTokens } from '@/theme/tokens'
import * as paletteModule from '@/theme/use-palette'

import { Toggle } from './toggle'

const src = join(__dirname, '..', '..')
const { dark, light } = themeTokens.colors

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (lighter! + 0.05) / (darker! + 0.05)
}

describe('Toggle', () => {
  afterEach(() => jest.restoreAllMocks())

  // Android's own thumb is green, and an off track in the muted fill can't be told from the surface.
  it('draws the thumb on Android in the app’s colours, and leaves the iOS one alone', async () => {
    const ios = await render(<Toggle accessibilityLabel="Hide amounts" value={false} />)
    expect(ios.getByRole('switch').props.thumbTintColor).toBeUndefined()
    await ios.unmount()

    jest.replaceProperty(Platform, 'OS', 'android')
    const android = await render(<Toggle accessibilityLabel="Hide amounts" value={false} />)
    const { thumbTintColor, trackTintColor, thumbColor, trackColorForFalse, tintColor } = android.getByLabelText('Hide amounts').props
    expect([thumbTintColor, thumbColor]).toContain(light.background)
    expect([trackTintColor, trackColorForFalse, tintColor]).toContain(light.input)
  })

  // React Native's own iOS switch sits at the top of its row (`alignSelf: 'flex-start'`).
  it('sits in the middle of its row on iOS', async () => {
    const view = await render(<Toggle accessibilityLabel="Hide amounts" value={false} />)
    expect(StyleSheet.flatten(view.getByRole('switch').props.style)).toMatchObject({ alignSelf: 'center' })
  })

  // Android's thumb is wider than its track: in the surface's colour it is a hole on dark.
  it('shows the Android thumb on dark, on the surface and on both tracks', async () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    jest.spyOn(paletteModule, 'usePalette').mockReturnValue(dark)
    const view = await render(<Toggle accessibilityLabel="Hide amounts" value={false} />)
    const { thumbTintColor, thumbColor } = view.getByLabelText('Hide amounts').props
    const thumb = (thumbTintColor ?? thumbColor) as string
    for (const behind of [dark.background, dark.card, dark.input]) expect(contrast(thumb, behind)).toBeGreaterThanOrEqual(3)
  })

  it.each(['light', 'dark'] as const)('shows its off track on every surface (%s)', (scheme) => {
    const colors = themeTokens.colors[scheme]
    // 3:1 is the contrast a control's edge needs; the thumb sits on both tracks.
    expect(contrast(colors.input, colors.background)).toBeGreaterThanOrEqual(3)
    expect(contrast(colors.primary, colors.background)).toBeGreaterThanOrEqual(3)
  })

  it('is the only way a screen draws a switch', () => {
    const direct = readdirSync(src, { encoding: 'utf8', recursive: true })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
      .filter((file) => /import \{[^}]*\bSwitch\b[^}]*\} from 'react-native'/.test(readFileSync(join(src, file), 'utf8')))
    expect(direct).toEqual(['components/ui/toggle.tsx'])
  })
})
