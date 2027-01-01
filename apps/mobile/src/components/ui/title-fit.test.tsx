import { act, fireEvent, render } from '@testing-library/react-native'
import { StyleSheet, View } from 'react-native'
import type { TestInstance } from 'test-renderer'

import { FormBar } from './form-bar'
import { ObjectHeader, PageHeader } from './page-header'
import { linesIn, longestWordWidth } from './text-width'

let mockFontScale = 1
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 402, height: 874, scale: 3, fontScale: mockFontScale }),
}))

const LARGEST = 3.571
/** Half of a 402pt row, less its insets and gaps. */
const SLOT = 177

beforeEach(() => { mockFontScale = LARGEST })

/** The view that holds a title, whose width is measured. */
const measuredAround = (title: TestInstance) => {
  let group = title.parent
  while (group && !group.props.onLayout) group = group.parent
  if (!group) throw new Error('Expected the title to have a measured parent')
  return group
}
const line = (text: string, width = 400) => ({ text, width, x: 0, y: 0, height: 20, ascender: 0, descender: 0, capHeight: 0, xHeight: 0 })

const sizeOf = (node: { props: { style?: unknown } }) => Number(StyleSheet.flatten(node.props.style as never)['fontSize'])
const bar = (title: string) => <FormBar closeLabel="Close" onClose={jest.fn()} onSave={jest.fn()} title={title} />

describe('a header title', () => {
  // "Edit incom-e", "Edit accou-nt": each broke inside a word at the largest size.
  it.each([
    'Edit income',
    'Edit account',
    'Konto bearbeiten',
    'Wiederkehrende Zahlung bearbeiten',
    'Dieser Vermögenswert konnte nicht geladen werden',
    'Resultado da criação desconhecido',
    'Échéancier à partir des échéances détectées',
  ])('keeps its words whole in a form, and is never smaller than at the normal size: %s', async (title) => {
    const view = await render(bar(title))
    const size = sizeOf(view.getByRole('header', { name: title })) * LARGEST
    expect(longestWordWidth(title, 'title', size / 16)).toBeLessThanOrEqual(SLOT)
    expect(size).toBeGreaterThanOrEqual(16)
    expect(size).toBeLessThan(16 * LARGEST)
    expect(size === 16 || linesIn(title, 'title', SLOT, size / 16) <= 3).toBe(true)
  })

  // "Konto bea-rbeiten" on a narrow Android phone with "Bold text", whose letters are wider than estimated.
  it.each([
    ['a form', () => bar('Konto bearbeiten')],
    ['a page', () => <PageHeader title="Konto bearbeiten" />],
    ['an object', () => <ObjectHeader title="Konto bearbeiten" />],
  ])('gets smaller in %s when the phone breaks a word all the same', async (_, show) => {
    const view = await render(show())
    const title = () => view.getByRole('header')
    const before = sizeOf(title())
    await fireEvent(title(), 'textLayout', { nativeEvent: { lines: [line('Konto bea'), line('rbeiten')] } })
    const after = sizeOf(title())
    expect(after).toBeLessThan(before)
    await fireEvent(title(), 'textLayout', { nativeEvent: { lines: [line('Konto '), line('bearbeiten')] } })
    expect(sizeOf(title())).toBe(after)
  })

  // Android reports the lines and the measured width together. On most phones that isn't the estimated one.
  it.each([
    ['a form', () => bar('Konto bearbeiten'), SLOT - 0.3],
    ['a page', () => <PageHeader title="Konto bearbeiten" />, 370.43],
    ['an object', () => <ObjectHeader action={<View />} title="Konto bearbeiten" />, 369.5],
  ])('gets smaller in %s when the broken word and another width are reported together', async (_, show, width) => {
    const view = await render(show())
    const title = () => view.getByRole('header')
    const layout = (width: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } })
    // The size that width gives by itself.
    await fireEvent(measuredAround(title()), 'layout', layout(width))
    const fitted = sizeOf(title())
    await view.unmount()

    const again = await render(show())
    const shown = again.getByRole('header')
    await act(async () => {
      shown.props.onTextLayout({ nativeEvent: { lines: [line('Konto bea'), line('rbeiten')] } })
      measuredAround(shown).props.onLayout(layout(width))
    })
    expect(sizeOf(again.getByRole('header'))).toBeLessThan(fitted)
  })

  // Android can break a word well before the end of the line, so the broken line says little about the room.
  it('gets no smaller than the widest line asks for when a word breaks early', async () => {
    mockFontScale = 2
    const view = await render(bar('Transaktion hinzufügen'))
    const title = () => view.getByRole('header')
    const before = sizeOf(title()) * 2
    await fireEvent(title(), 'textLayout', { nativeEvent: { lines: [line('Trans', 92), line('aktion ', 104), line('hinzufügen', 170)] } })
    expect(sizeOf(title()) * 2).toBeLessThan(before)
    expect(sizeOf(title()) * 2).toBeGreaterThan(before * 0.9)
  })

  // Both halves of "Regis-trieren" are short, so no line says how much room there is.
  it('gets smaller by a tenth at most each time a word is reported broken', async () => {
    mockFontScale = 2
    const view = await render(bar('Registrieren'))
    const title = () => view.getByRole('header')
    const before = sizeOf(title())
    await fireEvent(title(), 'textLayout', { nativeEvent: { lines: [line('Regis', 85), line('trieren', 110)] } })
    expect(sizeOf(title())).toBeLessThan(before)
    expect(sizeOf(title())).toBeCloseTo(before * 0.9)
  })

  it('keeps the size the person chose when its words fit', async () => {
    const view = await render(bar('New bill'))
    expect(sizeOf(view.getByRole('header'))).toBe(16)
    expect(view.getByRole('header').props.numberOfLines).toBeUndefined()
  })

  it('ends with "…" when a word is too long even at the normal size', async () => {
    const view = await render(bar('Vermögensverwaltungsgesellschaft'))
    expect(sizeOf(view.getByRole('header')) * LARGEST).toBeCloseTo(16)
    expect(view.getByRole('header').props.numberOfLines).toBe(1)
  })

  // On one line, an account named after an address ended inside the address.
  it.each([1.15, LARGEST])('lets a name with a long word break on a page, so it can be read, at text size %d', async (scale) => {
    mockFontScale = scale
    const name = 'Conta maria.fernandes.de.oliveira.santos@example.com Santander'
    const view = await render(<><PageHeader title={name} /><ObjectHeader title={name} /></>)
    for (const title of view.getAllByRole('header')) {
      expect(title.props.numberOfLines).toBe(3)
      expect(sizeOf(title) * scale).toBeCloseTo(16)
    }
  })

  it('changes nothing at the normal size', async () => {
    mockFontScale = 1
    const view = await render(<><View>{bar('Vermögensverwaltungsgesellschaft')}</View><PageHeader title="Kontoeinstellungsübersicht" /><ObjectHeader title="ActivoBank Current Account" /></>)
    const [form, page, object] = view.getAllByRole('header')
    for (const title of [form, page, object]) expect(sizeOf(title)).toBe(16)
    expect([form, page, object].map((title) => title.props.numberOfLines)).toEqual([undefined, undefined, 3])
  })

  it('fits the room a page leaves beside its controls', async () => {
    const view = await render(<ObjectHeader action={<View />} title="ActivoBank Current Account" />)
    const title = view.getByRole('header')
    const before = sizeOf(title)
    // As wide as the row less the controls.
    await fireEvent(measuredAround(title), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 44 } } })
    const after = sizeOf(view.getByRole('header'))
    expect(after).toBeLessThan(before)
    expect(longestWordWidth('ActivoBank', 'title', after / 16 * LARGEST)).toBeLessThanOrEqual(200)
  })

  it('puts a page’s help under a title that needs the width', async () => {
    const view = await render(<PageHeader helpText="What this is" title="Transactions" />)
    let group = view.getByRole('header').parent!
    while (StyleSheet.flatten(group.props.style)?.flexDirection !== 'row') group = group.parent!
    expect(StyleSheet.flatten(group.props.style).flexWrap).toBe('wrap')
    expect(longestWordWidth('Transactions', 'title', sizeOf(view.getByRole('header')) / 16 * LARGEST)).toBeLessThanOrEqual(370)
  })
})
