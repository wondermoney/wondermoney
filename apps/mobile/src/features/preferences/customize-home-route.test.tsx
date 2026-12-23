import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { CustomizeHomeRoute } from './customize-home-route'

const mockSave = jest.fn()
let mockSaveError = false

jest.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => false, replace: jest.fn() }) }))
jest.mock('./use-dashboard-layout', () => ({
  useDashboardLayout: () => ({ save: mockSave, saveError: mockSaveError }),
}))

beforeEach(() => {
  mockSave.mockReset()
  mockSaveError = false
})

it('retries the reset using the same empty preference that would restore defaults', async () => {
  const i18n = await initMobileI18n('en')
  const editor = () => (
    <I18nextProvider i18n={i18n}>
      <CustomizeHomeRoute />
    </I18nextProvider>
  )
  const view = await render(editor())
  await fireEvent.press(view.getByRole('button', { name: 'Reset to default' }))
  expect(mockSave).toHaveBeenNthCalledWith(1, [])

  mockSaveError = true
  await view.rerender(editor())
  await fireEvent.press(view.getByRole('button', { name: 'Try again' }))
  expect(mockSave).toHaveBeenNthCalledWith(2, [])
})

it('keeps both section changes when two controls fire before the next render', async () => {
  const i18n = await initMobileI18n('en')
  const view = await render(<I18nextProvider i18n={i18n}><CustomizeHomeRoute /></I18nextProvider>)
  const insights = view.getByTestId('customize-visible-insights')
  const cashflow = view.getByTestId('customize-visible-cashflow')

  await act(async () => {
    await Promise.all([
      fireEvent(insights, 'valueChange', false),
      fireEvent(cashflow, 'valueChange', false),
    ])
  })

  expect(mockSave).toHaveBeenLastCalledWith(expect.arrayContaining([
    { id: 'insights', hidden: true },
    { id: 'cashflow', hidden: true },
  ]))
})
