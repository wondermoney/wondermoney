import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { aiNotUsedReasonSchema } from './ai-not-used-reason'
import { ColumnMatchNotice, type ColumnMatchNoticeProps } from './column-match-notice'

const mockMutate = jest.fn()
let mockResend: { data?: { status: string }; isError: boolean; isPending: boolean } = { isError: false, isPending: false }
jest.mock('@/features/auth/use-resend-verification-email', () => ({
  useResendVerificationEmail: () => ({ ...mockResend, mutate: mockMutate }),
}))

async function renderNotice(props: Partial<ColumnMatchNoticeProps> = {}) {
  const i18n = await initMobileI18n('en')
  const onRetry = jest.fn()
  const view = await render(<I18nextProvider i18n={i18n}><ColumnMatchNotice reason="email_verification_required" onRetry={onRetry} {...props} /></I18nextProvider>)
  return { onRetry, view }
}

describe('ColumnMatchNotice', () => {
  beforeEach(() => { mockMutate.mockReset(); mockResend = { isError: false, isPending: false } })

  it('sends the confirmation email and tries the match again', async () => {
    const { onRetry, view } = await renderNotice()
    await fireEvent.press(view.getByRole('button', { name: 'Send confirmation email' }))
    expect(mockMutate).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'Try matching again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('offers another try after one that got no answer', async () => {
    const { onRetry, view } = await renderNotice({ reason: 'match_failed' })
    expect(view.getByText(/couldn't match the columns/)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Send confirmation email' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Try matching again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ data: { status: 'sent' }, isError: false, isPending: false }, /email sent/i, 'Resend confirmation email'],
    [{ data: { status: 'unavailable' }, isError: false, isPending: false }, /could not send/i, 'Send confirmation email'],
  ])('says how sending went and updates the button label', async (resend, message, buttonLabel) => {
    mockResend = resend
    const { view } = await renderNotice()
    expect(view.getByText(message)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: buttonLabel })).toBeOnTheScreen()
  })

  it('says when a new try found the email still unverified', async () => {
    const { view } = await renderNotice({ stillUnverified: true })
    expect(view.getByText(/isn't verified yet/i)).toBeOnTheScreen()
  })

  it('explains a used-up allowance with nothing to press', async () => {
    const { view } = await renderNotice({ reason: 'ai_allowance_exhausted' })
    expect(view.getByTestId('column-match-allowance')).toBeOnTheScreen()
    expect(view.queryByRole('button')).toBeNull()
  })

  it('reads a reason from a newer server as none', () => {
    expect(aiNotUsedReasonSchema.parse('something_new')).toBeUndefined()
    expect(aiNotUsedReasonSchema.parse('ai_allowance_exhausted')).toBe('ai_allowance_exhausted')
  })
})
