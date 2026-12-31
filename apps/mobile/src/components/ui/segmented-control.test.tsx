import path from 'node:path'

import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { fireEvent, render, screen, within } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { SegmentedControl } from './segmented-control'

const mockWindow = { width: 360, height: 800, scale: 3, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }))

/** A label's width as Android draws it: the type rounded up to a whole pixel. */
const drawn = (label: string, fontSize: number) => {
  GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), 'GeistSegments')
  const ctx = createCanvas(400, 100).getContext('2d')
  ctx.font = `500 ${Math.ceil(fontSize * mockWindow.fontScale * mockWindow.scale) / mockWindow.scale}px GeistSegments`
  return ctx.measureText(label).width
}

async function measured(labels: readonly string[], trackWidth: number, props: { fill?: boolean; size?: 'sm' } = {}) {
  await render(<SegmentedControl accessibilityLabel="Ansicht" onChange={jest.fn()} options={labels.map((label) => ({ value: label, label }))} testID="switch" value={labels[0]!} {...props} />)
  await fireEvent(screen.getByTestId('switch'), 'layout', { nativeEvent: { layout: { width: trackWidth } } })
  const hidden = within(screen.getByTestId('switch-measure', { includeHiddenElements: true }))
  for (const label of labels) await fireEvent(hidden.getByText(label, { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { width: drawn(label, 14) } } })
  return labels.map((label) => {
    const text = screen.getByText(label)
    return { text, style: StyleSheet.flatten(text.props.style), segment: StyleSheet.flatten(screen.getByRole('tab', { name: label }).props.style) }
  })
}

const options = [
  { value: 'avalanche', label: 'Lawinenmethode' },
  { value: 'snowball', label: 'Schneeballmethode' },
] as const

async function renderControl(props: { scrollable?: boolean } = {}) {
  await render(<SegmentedControl accessibilityLabel="Strategie" onChange={jest.fn()} options={options} testID="switch" value="avalanche" {...props} />)
  return screen.getAllByRole('tab').map((tab) => StyleSheet.flatten(tab.props.style))
}

describe('SegmentedControl', () => {
  it('keeps long labels inside its parent by narrowing the segments', async () => {
    const segments = await renderControl()
    expect(StyleSheet.flatten(screen.getByTestId('switch').props.style)).toMatchObject({ maxWidth: '100%', alignSelf: 'flex-start' })
    for (const segment of segments) expect(segment.flexShrink).toBe(1)
    expect(screen.getByText('Schneeballmethode').props).toMatchObject({ adjustsFontSizeToFit: true, numberOfLines: 1 })
  })

  it('lets a scrollable track grow past the screen', async () => {
    const segments = await renderControl({ scrollable: true })
    expect(StyleSheet.flatten(screen.getByTestId('switch').props.contentContainerStyle).maxWidth).toBeUndefined()
    for (const segment of segments) expect(segment.flexShrink).toBeUndefined()
  })

  it.each([1.353, 2.143])('gives every label the size its longest fits in, centred, at text size %d', async (fontScale) => {
    mockWindow.fontScale = fontScale
    const labels = ['Wertpapier', 'Sektor', 'Art']
    const segments = await measured(labels, 328, { fill: true })
    const room = (328 - 8) / 3 - 24
    expect(new Set(segments.map(({ style }) => style.fontSize)).size).toBe(1)
    expect(new Set(segments.map(({ style }) => style.lineHeight)).size).toBe(1)
    for (const { text, style } of segments) {
      expect(text.props.adjustsFontSizeToFit).toBe(false)
      expect(style.textAlign).toBe('center')
    }
    const widest = drawn('Wertpapier', segments[0]!.style.fontSize!)
    expect(widest).toBeLessThanOrEqual(room)
    expect(widest).toBeGreaterThan(room - 4)
  })

  it('leaves labels that fit at their size and their segments as wide as before', async () => {
    mockWindow.fontScale = 1
    for (const props of [{ fill: true }, {}, { size: 'sm' as const }]) {
      const padding = 'size' in props ? 8 : 12
      const natural = 8 + drawn('Monat', 14) + drawn('Jahr', 14) + padding * 4
      const segments = await measured(['Monat', 'Jahr'], 'fill' in props ? 328 : natural, props)
      for (const { style, segment } of segments) {
        expect(style).toMatchObject({ fontSize: 14, lineHeight: 20 })
        expect(segment.width).toBeUndefined()
      }
      await screen.unmount()
    }
  })

  it('narrows the segments of a hugging track, not the track, when their labels get smaller', async () => {
    mockWindow.fontScale = 2.143
    const labels = ['Lawinenmethode', 'Schneeballmethode']
    const segments = await measured(labels, 328)
    const natural = labels.map((label) => drawn(label, 14) + 24)
    const total = natural[0]! + natural[1]!
    segments.forEach(({ style, segment }, index) => {
      expect(segment).toMatchObject({ width: natural[index], flexShrink: 1 })
      expect(drawn(labels[index]!, style.fontSize!)).toBeLessThanOrEqual((natural[index]! / total) * 320 - 24)
    })
    expect(segments[0]!.style.fontSize).toBe(segments[1]!.style.fontSize)
  })
})
