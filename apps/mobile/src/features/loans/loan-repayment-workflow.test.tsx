import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import { LoanRepaymentWorkflow } from './loan-repayment-workflow'
import { mapLoan, mapRepayments } from './loans-view-model'
import { loanFixture, repaymentCandidateFixture, repaymentFixture } from './test-fixtures'

const loan = mapLoan(loanFixture)
const repayments = mapRepayments({ repayments: [repaymentFixture] })

const renderWorkflow = async (overrides: Partial<React.ComponentProps<typeof LoanRepaymentWorkflow>> = {}, locale = 'en') => {
  const i18n = await initMobileI18n(locale)
  const props: React.ComponentProps<typeof LoanRepaymentWorkflow> = {
    loan,
    candidates: { status: 'loaded', candidates: [repaymentCandidateFixture] },
    repayments,
    pending: false,
    refreshing: false,
    refreshRequired: false,
    onWrite: jest.fn().mockResolvedValue('success'),
    onRefreshCandidates: jest.fn(),
    onResolveUnknown: jest.fn().mockResolvedValue(true),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow {...props} /></I18nextProvider>)
  return { view, props }
}

describe('LoanRepaymentWorkflow', () => {
  it.each(['en', 'pt-PT', 'es'])('shows the candidate account and translated confidence in %s', async (locale) => {
    const candidate = { ...repaymentCandidateFixture, transaction: { ...repaymentCandidateFixture.transaction, accountName: 'Current account' } }
    const { view } = await renderWorkflow({ candidates: { status: 'loaded', candidates: [candidate] } }, locale)
    expect(view.getByText('Current account')).toBeOnTheScreen()
    const i18n = await initMobileI18n(locale)
    expect(view.getByText(new RegExp(i18n.t('loanRepayment.confidence.HIGH')))).toBeOnTheScreen()
    view.unmount()
  })

  it('shows the recorded payment in its settlement currency', async () => {
    const candidate = { ...repaymentCandidateFixture, transaction: { ...repaymentCandidateFixture.transaction, currencyCode: 'USD' } }
    const { view } = await renderWorkflow({ candidates: { status: 'loaded', candidates: [candidate] } })

    expect(view.getByText('$950.00')).toBeOnTheScreen()
    view.unmount()
  })

  it('reviews a split against the bank amount in the loan currency', async () => {
    const candidate = {
      ...repaymentCandidateFixture,
      amount: 800,
      maximumPaymentAmount: 950,
      transaction: { ...repaymentCandidateFixture.transaction, currencyCode: 'USD', settlementAmount: -800 },
    }
    const { view } = await renderWorkflow({ candidates: { status: 'loaded', candidates: [candidate] } })
    await fireEvent.press(view.getByRole('button', { name: 'Review candidate' }))
    await fireEvent.press(view.getByRole('button', { name: 'Review allocation' }))
    expect(view.getByRole('header', { name: 'Review repayment link' })).toBeOnTheScreen()
    view.unmount()
  })

  it('starts an unpriced payment with a blank allocation and accepts amounts from the loan statement', async () => {
    const candidate = { ...repaymentCandidateFixture, amount: 80, maximumPaymentAmount: null, suggestedAllocation: null }
    const { view } = await renderWorkflow({ candidates: { status: 'loaded', candidates: [candidate] } })
    await fireEvent.press(view.getByRole('button', { name: 'Review candidate' }))
    expect(view.getByLabelText('Principal')).toHaveProp('value', '')
    expect(view.getByLabelText('Total payment')).toHaveProp('value', '')
    await fireEvent.changeText(view.getByLabelText('Principal'), '100')
    await fireEvent.changeText(view.getByLabelText('Total payment'), '100')
    await fireEvent.press(view.getByRole('button', { name: 'Review allocation' }))
    expect(view.getByRole('header', { name: 'Review repayment link' })).toBeOnTheScreen()
    view.unmount()
  })

  it('requires an explicit frozen review before linking and explains classification-only behavior', async () => {
    const write = jest.fn().mockResolvedValue('success')
    const { view } = await renderWorkflow({ onWrite: write })
    expect(view.getByText(/does not move money or instruct a bank/i)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Review candidate' }))
    expect(view.getByRole('header', { name: 'Allocate candidate repayment' })).toBeOnTheScreen()
    expect(write).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Review allocation' }))
    expect(view.getByRole('header', { name: 'Review repayment link' })).toBeOnTheScreen()
    expect(write).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm change' }))
    expect(write).toHaveBeenCalledWith({ type: 'link', loanId: 7, transactionKey: 82, allocation: { principalAmount: 645, interestAmount: 300, feeAmount: 5, totalPaymentAmount: 950 } })
    view.unmount()
  })

  it('requires unlink confirmation and cancellation performs no write', async () => {
    const write = jest.fn().mockResolvedValue('success')
    const { view } = await renderWorkflow({ onWrite: write })
    await fireEvent.press(view.getByRole('button', { name: 'Unlink' }))
    expect(view.getByRole('header', { name: 'Unlink this repayment?' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Keep linked' }))
    expect(write).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Unlink' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm unlink' }))
    expect(write).toHaveBeenCalledWith({ type: 'unlink', loanId: 7, repaymentLinkId: 21 })
    view.unmount()
  })

  it('lets the API check the principal of a repayment made before a balance correction', async () => {
    const write = jest.fn().mockResolvedValue('success')
    const { view } = await renderWorkflow({ loan: { ...loan, outstanding: 0 }, onWrite: write })

    await fireEvent.press(view.getByRole('button', { name: 'Edit allocation' }))
    await fireEvent.changeText(view.getByLabelText('Principal'), '650')
    await fireEvent.changeText(view.getByLabelText('Interest'), '295')
    await fireEvent.press(view.getByRole('button', { name: 'Review allocation' }))

    expect(view.getByRole('header', { name: 'Review allocation change' })).toBeOnTheScreen()
    expect(write).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm change' }))
    expect(write).toHaveBeenCalledWith({ type: 'edit', loanId: 7, repaymentLinkId: 21, allocation: { principalAmount: 650, interestAmount: 295, feeAmount: 5, totalPaymentAmount: 950 } })
    view.unmount()
  })

  it('asks before changed amounts are lost, and not about the ones it opened with', async () => {
    const onDirtyChange = jest.fn()
    const { view } = await renderWorkflow({ onDirtyChange })
    const cancel = () => fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
    const isOpen = () => view.queryByLabelText('Principal') !== null
    for (const open of ['Review candidate', 'Edit allocation']) {
      await fireEvent.press(view.getByRole('button', { name: open }))
      await expectClosedAtOnce(cancel, isOpen)
      await fireEvent.press(view.getByRole('button', { name: open }))
      await fireEvent.changeText(view.getByLabelText('Principal'), '1')
      expect(onDirtyChange).toHaveBeenLastCalledWith(true)
      await expectAskedBeforeClosing(cancel, isOpen)
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    }
    view.unmount()
  })

  it('blocks every repayment action behind the unknown gate until both reads refresh', async () => {
    const resolve = jest.fn().mockResolvedValue(true)
    const { view } = await renderWorkflow({ refreshRequired: true, onResolveUnknown: resolve })
    expect(view.getByRole('alert')).toHaveTextContent(/isn't known whether your last repayment change was saved/)
    expect(view.queryByRole('button', { name: 'Review candidate' })).toBeNull()
    expect(view.queryByRole('button', { name: 'Edit allocation' })).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Refresh history and candidates' }))
    expect(resolve).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('discards the retained write after authoritative inspection instead of offering a replay', async () => {
    const i18n = await initMobileI18n('en')
    const common = { loan, candidates: { status: 'loaded' as const, candidates: [repaymentCandidateFixture] }, repayments, pending: false, refreshing: false, onWrite: jest.fn().mockResolvedValue('unknown' as const), onRefreshCandidates: jest.fn(), onResolveUnknown: jest.fn().mockResolvedValue(true) }
    const view = await render(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow {...common} refreshRequired={false} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Review candidate' }))
    await fireEvent.press(view.getByRole('button', { name: 'Review allocation' }))
    expect(view.getByRole('button', { name: 'Confirm change' })).toBeOnTheScreen()
    await view.rerender(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow {...common} refreshRequired /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Refresh history and candidates' }))
    await view.rerender(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow {...common} refreshRequired={false} /></I18nextProvider>)
    expect(view.queryByRole('button', { name: 'Confirm change' })).toBeNull()
    expect(view.getByRole('button', { name: 'Review candidate' })).toBeOnTheScreen()
    view.unmount()
  })

  it('uses localized accessible labels and marks only active confirmation busy', async () => {
    const { view } = await renderWorkflow({}, 'es')
    expect(view.getByRole('header', { name: 'Correspondencia de pagos' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Revisar candidato' }))
    await fireEvent.press(view.getByRole('button', { name: 'Revisar distribución' }))
    const i18n = await initMobileI18n('es')
    await view.rerender(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow loan={loan} candidates={{ status: 'loaded', candidates: [repaymentCandidateFixture] }} repayments={repayments} pending refreshing={false} refreshRequired={false} onWrite={jest.fn().mockResolvedValue('success')} onRefreshCandidates={jest.fn()} onResolveUnknown={jest.fn().mockResolvedValue(true)} /></I18nextProvider>)
    expect(view.getByRole('button', { name: 'Guardando…' }).props.accessibilityState).toMatchObject({ disabled: true, busy: true })
    expect(view.getByRole('button', { name: 'Cancelar' }).props.accessibilityState).toMatchObject({ disabled: true, busy: false })
    view.unmount()
  })

  it.each(['CLOSED', 'PAID_OFF'] as const)('offers only removing a repayment on a %s loan', async (status) => {
    const { view, props } = await renderWorkflow({ loan: { ...loan, status } })
    expect(view.queryByRole('button', { name: 'Review candidate' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit allocation' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Unlink' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm unlink' }))
    expect(props.onWrite).toHaveBeenCalledWith(expect.objectContaining({ type: 'unlink' }))
    view.unmount()
  })

  it('says the loan is closed when it was closed after this screen read it, and drops the edit', async () => {
    const onWrite = jest.fn().mockResolvedValue('closed')
    const { view, props } = await renderWorkflow({ onWrite })
    await fireEvent.press(view.getByRole('button', { name: 'Edit allocation' }))
    await fireEvent.press(view.getByRole('button', { name: 'Review allocation' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm change' }))
    expect(view.getByRole('alert')).toHaveTextContent(/closed or paid off/)
    const i18n = await initMobileI18n('en')
    await view.rerender(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow {...props} loan={{ ...loan, status: 'CLOSED' }} /></I18nextProvider>)
    expect(view.getByRole('alert')).toHaveTextContent(/closed or paid off/)
    expect(view.queryByRole('button', { name: 'Confirm change' })).not.toBeOnTheScreen()

    // Reopened: the edit is back, and can be saved.
    await view.rerender(<I18nextProvider i18n={i18n}><LoanRepaymentWorkflow {...props} loan={loan} /></I18nextProvider>)
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
    onWrite.mockResolvedValue('success')
    await fireEvent.press(view.getByRole('button', { name: 'Confirm change' }))
    expect(onWrite).toHaveBeenCalledTimes(2)
    view.unmount()
  })
})
