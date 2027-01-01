import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing } from '@/test/discard-question'

import { BankSetupNavigation } from './bank-setup-navigation'

const mockReplace = jest.fn()
const mockComplete = jest.fn()
let mockSkippable = true
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }))
jest.mock('@/features/onboarding/use-complete-onboarding', () => ({
  useCompleteOnboarding: () => ({ isPending: false, mutateAsync: mockComplete }),
}))
jest.mock('@/features/onboarding/use-onboarding-bootstrap', () => ({
  useOnboardingBootstrap: () => ({
    data: { onboarding: { version: 3, required: true, completed: false, skippable: mockSkippable, steps: [], supportedActions: ['skip'] } },
  }),
}))

async function setup(version: number | null, disabled = false, dirty = false) {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <BankSetupNavigation dirty={dirty} disabled={disabled} onBack={jest.fn()} onboardingVersion={version} />
    </I18nextProvider>,
  )
}

describe('bank setup during onboarding', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSkippable = true
  })

  it('finishes onboarding on Home when leaving an unfinished bank setup', async () => {
    const view = await setup(3)
    await fireEvent.press(view.getByText('Finish later'))
    expect(mockComplete).toHaveBeenCalledWith({ version: 3 })
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'))
  })

  it('asks before finishing onboarding loses what was typed', async () => {
    const view = await setup(3, false, true)
    await expectAskedBeforeClosing(() => fireEvent.press(view.getByText('Finish later')), () => mockComplete.mock.calls.length === 0)
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'))
    expect(mockComplete).toHaveBeenCalledTimes(1)
  })

  it('keeps the person in setup if the server could not save', async () => {
    mockComplete.mockRejectedValueOnce(new Error('offline'))
    const view = await setup(3)
    await fireEvent.press(view.getByText('Finish later'))
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it.each([null, 2])('does not finish another version or normal banking (%s)', async (version) => {
    const view = await setup(version)
    expect(view.queryByText('Finish later')).toBeNull()
  })

  it('honors mandatory setup and disables leaving during a bank operation', async () => {
    mockSkippable = false
    const required = await setup(3)
    expect(required.queryByText('Finish later')).toBeNull()
    await required.unmount()
    mockSkippable = true
    const pending = await setup(3, true)
    expect(pending.getByRole('button', { name: 'Finish later' })).toBeDisabled()
  })
})
