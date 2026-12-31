import { act, fireEvent, render } from '@testing-library/react-native'
import { createRef, type ComponentProps } from 'react'
import { AccessibilityInfo, Platform, type TextInput, type TextInputInstance } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { AuthTextInput } from '@/features/auth/auth-form-styles'
import { SettingsInput } from '@/features/more/settings-ui'
import { TextField } from '@/features/transactions/form-field'
import { initMobileI18n } from '@/lib/i18n'

type Input = ComponentProps<typeof TextInput>
const LONG = 'A long description that does not fit'
const FIELDS = [
  ['TextField', (props: Input) => <TextField label="Name" testID="field" {...props} />],
  ['the sign-in field', (props: Input) => <AuthTextInput testID="field" {...props} />],
  ['the settings field', (props: Input) => <SettingsInput testID="field" {...props} />],
] as const

const show = async (node: React.ReactElement) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}
type View = Awaited<ReturnType<typeof show>>
/** What Android reports for a text that has moved in its field: it is wider than the field. */
const moveText = (view: View, x: number) => fireEvent(view.getByTestId('field'), 'scroll', { nativeEvent: { contentOffset: { x, y: 0 } } })
const touches = (view: View) => view.getByTestId('field-box').props.pointerEvents

describe.each(FIELDS)('%s on Android', (_name, field) => {
  beforeEach(() => { jest.replaceProperty(Platform, 'OS', 'android') })
  afterEach(() => { jest.restoreAllMocks() })

  it('leaves the drag to the form only while a text wider than it is not being edited', async () => {
    const onFocus = jest.fn()
    const view = await show(field({ onFocus, value: LONG }))
    // A text that fits doesn't hold a drag, so its field keeps its touches: one tap opens the keyboard at that letter.
    expect(touches(view)).toBe('box-none')
    await moveText(view, 134)
    expect(touches(view)).toBe('box-only')
    await fireEvent(view.getByTestId('field'), 'focus')
    expect(touches(view)).toBe('box-none')
    expect(onFocus).toHaveBeenCalledTimes(1)
    await fireEvent(view.getByTestId('field'), 'blur')
    expect(touches(view)).toBe('box-only')
    await moveText(view, 0)
    expect(touches(view)).toBe('box-none')
  })

  it('keeps its touches while TalkBack is on', async () => {
    const isOn = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true)
    const view = await show(field({ value: LONG }))
    await act(async () => undefined)
    await moveText(view, 134)
    expect(touches(view)).toBe('box-none')
    isOn.mockResolvedValue(false)
  })

  it('gets the focus from a tap while the form has its touches', async () => {
    const ref = createRef<TextInputInstance>()
    const view = await show(field({ ref, value: LONG } as Input))
    const focus = jest.spyOn(ref.current!, 'focus').mockClear()
    expect(view.getByTestId('field-box').props.onStartShouldSetResponder()).toBe(false)
    await moveText(view, 134)
    const box = view.getByTestId('field-box')
    expect(box.props.onStartShouldSetResponder()).toBe(true)
    const touch = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } })
    // A drag no scroll view took, as in a form that fits on the screen, is not a tap.
    await fireEvent(box, 'responderGrant', touch(100, 400))
    await fireEvent(box, 'responderRelease', touch(100, 340))
    expect(focus).not.toHaveBeenCalled()
    await fireEvent(box, 'responderGrant', touch(100, 400))
    await fireEvent(box, 'responderRelease', touch(103, 404))
    expect(focus).toHaveBeenCalledTimes(1)
  })
})

it.each(FIELDS)('changes nothing in %s on iOS', async (_name, field) => {
  const view = await show(field({ value: LONG }))
  expect(view.queryByTestId('field-box')).toBeNull()
})

it('leaves a note as it is', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  const view = await show(<TextField label="Note" multiline testID="field" value={LONG} />)
  expect(view.queryByTestId('field-box')).toBeNull()
  jest.restoreAllMocks()
})
