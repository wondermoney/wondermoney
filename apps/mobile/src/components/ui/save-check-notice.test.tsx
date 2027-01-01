import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { initMobileI18n } from '@/lib/i18n'

import { FormBar } from './form-bar'

function Form({ isSaved, save }: { isSaved: () => Promise<boolean>; save: () => Promise<unknown> }) {
  const saveCheck = useSaveCheck()
  return <FormBar closeLabel="Close" onClose={jest.fn()} onSave={() => { void saveCheck.watch(save, isSaved).catch(() => undefined) }} saveCheck={saveCheck} testID="form" />
}

const show = async (form: React.ReactElement) => render(<I18nextProvider i18n={await initMobileI18n('en')}>{form}</I18nextProvider>)
const press = async (target: ReturnType<typeof screen.getByTestId>) => { await act(async () => { fireEvent.press(target) }) }
const saveButton = () => screen.getByTestId('form-save')
const checkButton = () => screen.getByRole('button', { name: 'Check now' })

describe('a save that was never answered', () => {
  it('takes no second save until the check has said whether the first is there', async () => {
    const save = jest.fn().mockRejectedValue(new ApiError('network'))
    const isSaved = jest.fn().mockRejectedValueOnce(new ApiError('network')).mockResolvedValueOnce(true)
    await show(<Form isSaved={isSaved} save={save} />)

    await press(saveButton())
    expect(screen.getByText("We couldn't confirm the save")).toBeTruthy()
    expect(saveButton().props.accessibilityState).toMatchObject({ disabled: true })
    await press(saveButton())
    expect(save).toHaveBeenCalledTimes(1)
    // Nothing is read until the person asks.
    expect(isSaved).not.toHaveBeenCalled()

    await press(checkButton())
    expect(screen.getByText("We couldn't check")).toBeTruthy()
    expect(saveButton().props.accessibilityState).toMatchObject({ disabled: true })

    await press(checkButton())
    expect(screen.getByText("It's already there")).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull()
    expect(saveButton().props.accessibilityState).toMatchObject({ disabled: false })
  })

  it('says that it is checking, and that nothing was found', async () => {
    let answer: (saved: boolean) => void = () => undefined
    await show(<Form isSaved={() => new Promise((resolve) => { answer = resolve })} save={() => Promise.reject(new ApiError('network'))} />)
    await press(saveButton())
    await press(checkButton())
    expect(screen.getByRole('button', { name: 'Checking…' }).props.accessibilityState).toMatchObject({ busy: true, disabled: true })
    expect(saveButton().props.accessibilityState).toMatchObject({ disabled: true })
    await act(async () => { answer(false) })
    expect(screen.getByText("We didn't find it")).toBeTruthy()
    expect(saveButton().props.accessibilityState).toMatchObject({ disabled: false })
  })

  it.each([
    ['an answer that is a refusal', new ApiError('http', 400)],
    ['a feature this server has off', new ApiError('http', 501)],
    ['a save that never left the phone', new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' })],
    ['a save cancelled before it was sent', new ApiError('cancelled', undefined, { writeDispatchState: 'pre-dispatch' })],
  ])('can be sent again after %s', async (_name, error) => {
    const save = jest.fn().mockRejectedValue(error)
    await show(<Form isSaved={jest.fn()} save={save} />)
    await press(saveButton())
    expect(screen.queryByTestId('save-check')).toBeNull()
    await press(saveButton())
    expect(save).toHaveBeenCalledTimes(2)
  })
})
