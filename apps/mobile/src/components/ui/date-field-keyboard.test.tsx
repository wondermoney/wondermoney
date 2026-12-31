import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { DateTimePickerProps } from '@expo/ui/community/datetime-picker'
import { I18nextProvider } from 'react-i18next'
import { Keyboard, Platform } from 'react-native'

import { AmountEntry } from '@/components/ui/amount-entry'
import { initMobileI18n } from '@/lib/i18n'

let mockPicker: DateTimePickerProps | null = null
jest.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: (props: DateTimePickerProps) => {
    mockPicker = props
    return null
  },
}))

// Tests get the typed date (`usesNativePicker`), decided when the module loads; these want the calendar.
const { DateField } = (() => {
  const environment = jest.replaceProperty(process.env, 'NODE_ENV', 'development')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaded = require('./date-field') as typeof import('./date-field')
  environment.restore()
  return loaded
})()

/** A form with an amount that is only settled when its field loses the focus, and a date. */
function Form({ appearance }: { appearance: 'field' | 'row' }) {
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState<string | null>('2026-12-31')
  return (
    <>
      <AmountEntry accessibilityLabel="Amount" allowExpressions caption="Amount" currency="EUR" locale="en" onChangeText={setAmount} value={amount} />
      <DateField appearance={appearance} label="Valid from" onChange={setDate} testID="date" value={date} />
    </>
  )
}

describe('a date row’s calendar and the keyboard', () => {
  let dismiss: jest.SpyInstance

  beforeEach(() => {
    mockPicker = null
    dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {})
  })

  afterEach(() => jest.restoreAllMocks())

  describe.each(['ios', 'android'] as const)('on %s', (os) => {
    it.each(['row', 'field'] as const)('closes the keyboard and keeps what was typed (%s)', async (appearance) => {
      jest.replaceProperty(Platform, 'OS', os)
      const i18n = await initMobileI18n('en')
      await render(<I18nextProvider i18n={i18n}><Form appearance={appearance} /></I18nextProvider>)
      await fireEvent.changeText(screen.getByLabelText('Amount'), '12+3')
      expect(dismiss).not.toHaveBeenCalled()

      await fireEvent.press(screen.getByTestId('date-trigger'))
      expect(dismiss).toHaveBeenCalledTimes(1)
      expect(mockPicker).not.toBeNull()

      // The blur reaches JavaScript after the calendar has opened.
      await fireEvent(screen.getByLabelText('Amount'), 'blur')
      await act(async () => { mockPicker?.onValueChange?.({} as never, new Date(2027, 0, 5)) })
      expect(screen.getByLabelText('Amount').props.value).toBe('15')
      expect(screen.getByTestId('date-trigger').props.accessibilityValue).toEqual({ text: 'Jan 5, 2027' })
    })
  })

  it('leaves the keyboard alone when the calendar closes', async () => {
    const i18n = await initMobileI18n('en')
    await render(<I18nextProvider i18n={i18n}><Form appearance="row" /></I18nextProvider>)
    await fireEvent.press(screen.getByTestId('date-trigger'))
    await fireEvent.press(screen.getByTestId('date-trigger'))
    expect(dismiss).toHaveBeenCalledTimes(1)
  })
})
