import { fireEvent, render } from '@testing-library/react-native'
import { useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { AmountEntry } from './amount-entry'
import { FormTextRow } from './form-row'

type RowProps = Partial<React.ComponentProps<typeof FormTextRow>>
function Row({ value = '', ...props }: RowProps) {
  const [text, setText] = useState(value)
  return <FormTextRow label="Name" onChangeText={setText} testID="field" value={text} {...props} />
}
const show = async (node: React.ReactElement) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}
type View = Awaited<ReturnType<typeof show>>
const styleOf = (view: View) => StyleSheet.flatten(view.getByTestId('field').props.style)
/** Lays out the row's slot and the field in it, as the phone does. */
const layOut = async (view: View, slot: number, field: number) => {
  await fireEvent(view.getByTestId('field-slot'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: slot, height: 44 } } })
  await fireEvent(view.getByTestId('field'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: field, height: 44 } } })
}

describe('a text field in a form on Android', () => {
  beforeEach(() => { jest.replaceProperty(Platform, 'OS', 'android') })
  afterEach(() => { jest.restoreAllMocks() })

  // Android takes right-aligned and centred text on one line for wider than its field, and the field keeps the drag.
  it('is as wide as its text at the row’s right edge, not right-aligned', async () => {
    const view = await show(<Row value="Groceries" />)
    expect(styleOf(view).textAlign).toBe('left')
    expect(styleOf(view).flex).toBeUndefined()
    expect(StyleSheet.flatten(view.getByTestId('field-slot').props.style)).toMatchObject({ flex: 1, flexDirection: 'row', justifyContent: 'flex-end' })
  })

  it('leaves the drag to the form while a text longer than the field is not being edited', async () => {
    const view = await show(<Row value="A long name" />)
    await layOut(view, 200, 90)
    expect(view.getByTestId('field-slot').props).toMatchObject({ collapsable: false, pointerEvents: 'box-none' })
    await layOut(view, 200, 200)
    expect(view.getByTestId('field-slot').props.pointerEvents).toBe('none')
    await fireEvent(view.getByTestId('field'), 'focus')
    expect(view.getByTestId('field-slot').props.pointerEvents).toBe('box-none')
    await fireEvent(view.getByTestId('field'), 'blur')
    expect(view.getByTestId('field-slot').props.pointerEvents).toBe('none')
  })

  it('leaves the drag on a password to the form until it is being edited', async () => {
    const view = await show(<Row secureTextEntry value="secret" />)
    // Its dots are not as wide as its text, so it can't fit itself to them.
    expect(styleOf(view)).toMatchObject({ flex: 1, textAlign: 'right' })
    expect(view.getByTestId('field-slot').props.pointerEvents).toBe('none')
    await fireEvent(view.getByTestId('field'), 'focus')
    expect(view.getByTestId('field-slot').props.pointerEvents).toBe('box-none')
  })

  it('keeps room for the caret in an empty field without a placeholder', async () => {
    const view = await show(<Row />)
    expect(styleOf(view).minWidth).toBeGreaterThan(0)
    await fireEvent.changeText(view.getByTestId('field'), 'a')
    expect(styleOf(view).minWidth).toBe(0)
  })

  it('leaves a note as it is', async () => {
    const view = await show(<Row multiline value="Note" />)
    expect(view.queryByTestId('field-slot')).toBeNull()
    expect(styleOf(view).textAlign).toBeUndefined()
  })

  it('does not centre the text of the amount field, and fits an empty one’s line', async () => {
    const view = await show(<AmountEntry accessibilityLabel="Amount" currency="EUR" locale="en" onChangeText={jest.fn()} testID="field" value="" />)
    const style = styleOf(view)
    expect(style).toMatchObject({ textAlign: 'left', includeFontPadding: false })
    // Geist Mono's own line is 1.3 times its size.
    expect(style.lineHeight).toBeGreaterThan(Number(style.fontSize) * 1.3)
  })
})

it('changes nothing on iOS, where a drag on a field scrolls the form', async () => {
  const view = await show(<Row value="Groceries" />)
  expect(view.queryByTestId('field-slot')).toBeNull()
  expect(styleOf(view)).toMatchObject({ flex: 1, textAlign: 'right' })
})
