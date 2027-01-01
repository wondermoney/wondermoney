import { render } from '@testing-library/react-native'
import { Platform, StyleSheet, View } from 'react-native'

import { FormRow, FormTextRow } from './form-row'
import { textWidth } from './text-width'

let mockFontScale = 1
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ fontScale: mockFontScale, height: 800, scale: 3, width: 360 }) }))

const styleOf = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>
const show = (props: Partial<React.ComponentProps<typeof FormRow>> = {}) => render(<FormRow label="Field for condition 1" onPress={jest.fn()} testID="row" value="Description" {...props} />)

describe('a choice in a form', () => {
  afterEach(() => { mockFontScale = 1 })

  // Beside the label at 1.5 times the text size, there is no room for "Description" on a phone: it broke in two.
  it.each([1.15, 1.3, 1.5])('moves the value under the label when they do not fit side by side at text size %d', async (scale) => {
    mockFontScale = scale
    const view = await show()
    expect(styleOf(view.getByTestId('row')).flexWrap).toBe('wrap')
    // As wide as its text, not what the label leaves, so that it wraps as a whole.
    expect(styleOf(view.getByText('Description'))).toMatchObject({ flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%' })
  })

  it('moves the mark with its value', async () => {
    mockFontScale = 1.5
    const view = await show({ valueLeading: <></> })
    expect(styleOf(view.getByText('Description').parent!)).toMatchObject({ flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%' })
  })

  // German's "Originalbeschreibung" lost its last letter to a second line at the normal size.
  it('moves a single word under the label at any size', async () => {
    const view = await show({ value: 'Originalbeschreibung' })
    // Rows that wrap start at the top of the row's 56 pt unless told otherwise.
    expect(styleOf(view.getByTestId('row'))).toMatchObject({ flexWrap: 'wrap', alignContent: 'center' })
  })

  it('keeps a value of several words beside the label at the normal size', async () => {
    const view = await show({ value: 'does not contain' })
    expect(styleOf(view.getByTestId('row')).flexWrap).toBeUndefined()
    expect(styleOf(view.getByText('does not contain'))).toMatchObject({ flexGrow: 1, width: 0, minWidth: 0 })
  })

  // "Card payment" ran out of its row: a view keeps the first `flex: 1` or `flexBasis` it had, but not its width.
  it.each([
    ['a value', undefined],
    ['a value with a mark', <View key="mark" />],
  ])('gives the room back when the text size goes down with the form open: %s', async (_, valueLeading) => {
    mockFontScale = VERY_LARGE
    const row = () => <FormRow label="Type" onPress={() => undefined} value="Card payment" valueLeading={valueLeading} />
    const view = await render(row())
    const held = () => styleOf(valueLeading ? view.getByText('Card payment').parent! : view.getByText('Card payment'))
    expect(held()).toMatchObject({ flexBasis: 'auto', width: 'auto', maxWidth: '100%' })
    mockFontScale = 1
    await view.rerender(row())
    expect(held()).toMatchObject({ flexGrow: 1, width: 0 })
    expect(held().flex).toBeUndefined()
    expect(held().flexBasis).toBeUndefined()
  })
})

/** The phones' accessibility-large text. */
const VERY_LARGE = 2.143

describe('a field in a form', () => {
  afterEach(() => { mockFontScale = 1; jest.restoreAllMocks() })

  const rowOf = (node: { parent: unknown }) => styleOf(node.parent as never)
  const showField = (props: Partial<React.ComponentProps<typeof FormTextRow>> = {}) =>
    render(<FormTextRow label="Amount per occurrence" onChangeText={jest.fn()} testID="field" value="1,800.00" {...props} />)

  // "Salary" and "1,800.00" were cut to "Sal…" and "18…" beside their labels.
  it.each([1.15, VERY_LARGE])('goes below its label when its text does not fit beside it at text size %d', async (scale) => {
    mockFontScale = scale
    const view = await showField()
    const field = view.getByTestId('field')
    expect(rowOf(field)).toMatchObject({ flexWrap: 'wrap', alignContent: 'center' })
    // Takes the room its text needs, then the rest of the line.
    expect(styleOf(field)).toMatchObject({ flexGrow: 1, minWidth: 0, textAlign: 'right' })
    expect(Number(styleOf(field).width)).toBeGreaterThanOrEqual(textWidth('1,800.00', 'input', scale))
  })

  it('makes room for its placeholder, and for a finger when it has none', async () => {
    mockFontScale = VERY_LARGE
    const hinted = await showField({ placeholder: 'Salary, rent', value: '' })
    expect(Number(styleOf(hinted.getByTestId('field')).width)).toBeGreaterThanOrEqual(textWidth('Salary, rent', 'input', VERY_LARGE))
    await hinted.unmount()
    const empty = await showField({ value: '' })
    expect(Number(styleOf(empty.getByTestId('field')).width)).toBeGreaterThanOrEqual(44)
  })

  it('goes below with the view that holds it on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    mockFontScale = VERY_LARGE
    const view = await showField()
    const slot = view.getByTestId('field-slot')
    expect(rowOf(slot).flexWrap).toBe('wrap')
    expect(Number(styleOf(slot).width)).toBeGreaterThanOrEqual(textWidth('1,800.00', 'input', VERY_LARGE))
    expect(styleOf(view.getByTestId('field')).width).toBeUndefined()
  })

  it('takes a password’s eye along', async () => {
    mockFontScale = VERY_LARGE
    const view = await showField({ secureTextEntry: true, value: 'secret words' })
    const both = view.getByTestId('field-secure')
    expect(rowOf(both).flexWrap).toBe('wrap')
    expect(both).toContainElement(view.getByTestId('field'))
    expect(both).toContainElement(view.getByTestId('password-visibility-toggle'))
    // The eye's room comes from the row's inset, at the same place as at the normal size.
    expect(rowOf(both).paddingRight).toBe(4)
    expect(Number(styleOf(both).width)).toBeGreaterThanOrEqual(textWidth('secret words', 'input', VERY_LARGE) + 44)
  })

  // React Native lays a view out with the first `flexBasis` it had. Only a `width` changes as the person types.
  it.each([
    ['ios', 'field', false],
    ['android', 'field-slot', false],
    ['ios', 'field-secure', true],
    ['android', 'field-secure', true],
  ] as const)('asks for more room with each letter, on %s in %s', async (os, testID, secureTextEntry) => {
    jest.replaceProperty(Platform, 'OS', os)
    mockFontScale = VERY_LARGE
    const view = await showField({ value: '', secureTextEntry })
    const before = styleOf(view.getByTestId(testID))
    await view.rerender(<FormTextRow label="Name" onChangeText={() => undefined} secureTextEntry={secureTextEntry} testID="field" value="Savings" />)
    const after = styleOf(view.getByTestId(testID))
    expect(Number(after.width)).toBeGreaterThan(Number(before.width) + 44)
    for (const style of [before, after]) expect(style).toMatchObject({ flex: 0, flexGrow: 1, flexBasis: 'auto' })
  })

  // Without the limit, a long value pushed the field out of the row.
  it.each(['ios', 'android'] as const)('is never wider than the row, whatever is in it, on %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os)
    mockFontScale = VERY_LARGE
    const long = 'maria.fernandes.de.oliveira@example.com'
    for (const props of [{ value: long }, { value: '', placeholder: long }, { value: long, secureTextEntry: true }]) {
      const view = await showField(props)
      const limited = view.getByTestId(props.secureTextEntry ? 'field-secure' : os === 'android' ? 'field-slot' : 'field')
      // On the element that asks for the text's width, and with no margin that would move it out again.
      expect(Number(styleOf(limited).width)).toBeGreaterThan(360)
      expect(styleOf(limited)).toMatchObject({ maxWidth: '100%' })
      expect(styleOf(limited).marginRight ?? 0).toBe(0)
      await view.unmount()
    }
  })

  it('stays beside its label at the normal size, however long its text', async () => {
    const view = await showField({ value: 'A name that is longer than the room there is for it' })
    const field = view.getByTestId('field')
    expect(rowOf(field).flexWrap).toBeUndefined()
    // All the label leaves, as `flex: 1` gives it.
    expect(styleOf(field)).toMatchObject({ flexGrow: 1, width: 0, minWidth: 0, minHeight: 44, textAlign: 'right' })
  })

  // With `flex: 1` at the normal size the field kept its large room, and a long name ended up outside the row.
  it('gives the room back when the text size goes down with the form open', async () => {
    mockFontScale = VERY_LARGE
    const view = await showField({ value: 'Joint savings account for the house' })
    mockFontScale = 1
    await view.rerender(<FormTextRow label="Name" onChangeText={() => undefined} testID="field" value="Joint savings account for the holidays" />)
    expect(styleOf(view.getByTestId('field'))).toMatchObject({ flex: 0, flexGrow: 1, flexBasis: 'auto', width: 0 })
  })

  it('leaves a note, which is below its label at any size, as it is', async () => {
    mockFontScale = VERY_LARGE
    const view = await showField({ multiline: true, value: 'A note' })
    expect(rowOf(view.getByTestId('field')).flexWrap).toBeUndefined()
    expect(styleOf(view.getByTestId('field')).width).toBeUndefined()
  })
})
