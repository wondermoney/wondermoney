import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import { InstallmentPlanEditor } from './installment-plan-editor'
import { planDetailFixture } from './test-fixtures'

const mockSave = jest.fn()
const mockMutation = { mutateAsync: mockSave, error: null as ApiError | null, isPending: false }
jest.mock('./use-installment-plan-mutations', () => ({
  ...jest.requireActual('./use-installment-plan-mutations'),
  useEditInstallmentPlan: () => mockMutation,
}))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ data: { categories: [] } }) }))

async function openEditor() {
  const i18n = await initMobileI18n('en')
  const onClose = jest.fn()
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <InstallmentPlanEditor plan={planDetailFixture} onClose={onClose} />
    </I18nextProvider>,
  )
  return { view, onClose }
}

beforeEach(() => {
  mockSave.mockReset()
  mockMutation.error = null
})

it('rejects empty or unchanged descriptions and only sends one patch during a save', async () => {
  let finish!: () => void
  mockSave.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
  const { view, onClose } = await openEditor()
  const save = view.getByRole('button', { name: 'Save' })
  const field = view.getByDisplayValue('Laptop')
  expect(save).toBeDisabled()
  await fireEvent.changeText(field, '  ')
  expect(save).toBeDisabled()
  await fireEvent.changeText(field, ' Laptop case ')
  await fireEvent.press(save)
  await fireEvent.press(save)
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(mockSave).toHaveBeenCalledWith({ planId: 11, changes: { description: 'Laptop case' } })
  expect(onClose).not.toHaveBeenCalled()
  await act(async () => { finish() })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('keeps the draft open after a failed write', async () => {
  mockMutation.error = new ApiError('network')
  mockSave.mockRejectedValue(mockMutation.error)
  const { view, onClose } = await openEditor()
  await fireEvent.changeText(view.getByDisplayValue('Laptop'), 'Desk')
  await fireEvent.press(view.getByRole('button', { name: 'Save' }))
  expect(view.getByText(/Could not reach the server/)).toBeOnTheScreen()
  expect(view.getByDisplayValue('Desk')).toBeOnTheScreen()
  expect(onClose).not.toHaveBeenCalled()
})

it('asks before a changed description is lost', async () => {
  const { view, onClose } = await openEditor()
  const leave = () => fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
  const isOpen = () => onClose.mock.calls.length === 0
  await fireEvent.changeText(view.getByDisplayValue('Laptop'), 'Desk')
  await expectAskedBeforeClosing(leave, isOpen)
  onClose.mockClear()
  await fireEvent.changeText(view.getByDisplayValue('Desk'), 'Laptop')
  await expectClosedAtOnce(leave, isOpen)
})
