import { act, fireEvent, render, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { LoanDetailScreen } from './loan-detail-screen'
import { loansResponseSchema } from './loans-contract'
import { LoansScreen } from './loans-screen'
import { mapLoan, mapLoans, mapRepayments } from './loans-view-model'
import { loanFixture, repaymentFixture } from './test-fixtures'

const renderScreen = async (node: React.ReactElement) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

describe('loan screens', () => {
  it('leads with what is owed, the month and how much is repaid, and shows no totals without the overview', async () => {
    const loans = mapLoans({ loans: [loanFixture] })
    const overview = { currency: 'EUR', interestFeesThisMonth: 0, monthlyRepaymentTotal: 742.18, netWorthImpact: -180_000, repaymentsNeedingReviewCount: 0, totalOutstandingDebt: 180_000 }
    const view = await renderScreen(<LoansScreen state={{ status: 'loaded', loans }} overview={overview} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(view.getByRole('header', { name: 'Loans' })).toBeOnTheScreen()
    const summary = within(view.getByTestId('loans-summary'))
    expect(summary.getAllByText(/^(Outstanding debt|Monthly repayments|Interest and fees this month)$/).map((node) => node.props.children)).toEqual(['Outstanding debt', 'Monthly repayments', 'Interest and fees this month'])
    expect(summary.queryByText('Need review')).not.toBeOnTheScreen()
    expect(summary.queryByText(/left out of the total/)).not.toBeOnTheScreen()
    expect(summary.getByText('18% repaid')).toBeOnTheScreen()
    expect(summary.getByText('€40,000.00 of €220,000.00')).toBeOnTheScreen()
    await view.unmount()
    const partial = await renderScreen(<LoansScreen state={{ status: 'loaded', loans }} overview={{ ...overview, repaymentsNeedingReviewCount: 2, unconvertedLoanCount: 1 }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(partial.getByText('Need review')).toBeOnTheScreen()
    expect(partial.getByText(/^1 loan is left out of the total/)).toBeOnTheScreen()
    await partial.unmount()
    const without = await renderScreen(<LoansScreen state={{ status: 'loaded', loans }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(without.queryByTestId('loans-summary')).not.toBeOnTheScreen()
  })

  it('offers no loan to add when the household takes no changes from the person', async () => {
    for (const loans of [[], mapLoans({ loans: [loanFixture] })]) {
      const view = await renderScreen(<LoansScreen state={{ status: 'loaded', loans }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} />)
      expect(view.queryByRole('button', { name: 'Add loan' })).toBeNull()
      await view.unmount()
    }
  })

  it('shows each loan\'s type, progress and next payment', async () => {
    const view = await renderScreen(<LoansScreen state={{ status: 'loaded', loans: mapLoans({ loans: [loanFixture] }) }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(view.getByText('Mortgage')).toBeOnTheScreen()
    expect(view.getByText('18% repaid')).toBeOnTheScreen()
    expect(view.getByText('Next payment Aug 5, 2026')).toBeOnTheScreen()
    expect(view.getByText('€950.00')).toBeOnTheScreen()
  })

  it('shows mixed currencies only on their own loans without a combined total', async () => {
    const loans = mapLoans({ loans: [loanFixture, { ...loanFixture, loanKey: 8, name: 'US loan', currency: { currencyKey: 2, code: 'USD' }, outstandingPrincipal: 2_000 }] })
    const view = await renderScreen(<LoansScreen state={{ status: 'loaded', loans }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(view.getByText('€180,000.00')).toBeOnTheScreen()
    expect(view.getByText('$2,000.00')).toBeOnTheScreen()
    expect(view.queryByText(/182,000/)).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: /Home loan.*EUR/ })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: /US loan.*USD/ })).toBeOnTheScreen()
  })

  it('shows truthful empty, stale, invalid, and loading states', async () => {
    const empty = await renderScreen(<LoansScreen state={{ status: 'loaded', loans: [] }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(empty.getByText('No loans yet')).toBeOnTheScreen()
    expect(empty.getByRole('button', { name: 'Add loan' })).toBeOnTheScreen()
    // Matches web's data-forward preview: an empty list still shows an example loan.
    expect(empty.getByText('Mortgage')).toBeOnTheScreen()
    expect(empty.getByText('Remaining term')).toBeOnTheScreen()
    expect(empty.getByText('28y 4m')).toBeOnTheScreen()
    empty.unmount()
    const stale = await renderScreen(<LoansScreen state={{ status: 'refresh-error', loans: [mapLoan(loanFixture)] }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(stale.getByRole('alert', { name: /previously loaded loans/ })).toBeOnTheScreen(); stale.unmount()
    const invalid = await renderScreen(<LoansScreen state={{ status: 'invalid-response' }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(invalid.getByRole('header', { name: 'Could not verify loan data' })).toBeOnTheScreen(); invalid.unmount()
    const loading = await renderScreen(<LoansScreen state={{ status: 'loading' }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(loading.getByRole('progressbar', { name: 'Loading loans' })).toBeOnTheScreen()
  })

  it('shows optional detail, bounded progress, and all repayment allocations separately', async () => {
    const loan = mapLoan({ ...loanFixture, progressPercentage: 120 })
    const repayments = mapRepayments({ repayments: [repaymentFixture] })
    const view = await renderScreen(<LoanDetailScreen state={{ status: 'loaded', loan, history: { status: 'loaded', repayments } }} onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(view.getByText('€180,000.00')).toBeOnTheScreen()
    expect(view.getAllByText('Example lender').length).toBeGreaterThan(0)
    expect(view.getByText('Fixed until 2028')).toBeOnTheScreen()
    expect(view.getByLabelText('Principal, €645.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Interest, €300.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Fees, €5.00')).toBeOnTheScreen()
    expect(view.getAllByText('€950.00').length).toBeGreaterThanOrEqual(2)
    expect(view.getByText(/Only principal reduces the loan balance/)).toBeOnTheScreen()
    // The history sends the payment's amount without its currency, so the row states the allocated total only.
    expect(view.queryByText(/transaction amount|endpoint/i)).toBeNull()
    expect(view.getByTestId('loan-progress').props.style[1].width).toBe('100%')
  })

  it('can retry a stale payoff projection with its previous savings visible', async () => {
    const onRetryProjection = jest.fn()
    const onRefresh = jest.fn()
    const view = await renderScreen(
      <LoanDetailScreen
        state={{
          status: 'loaded',
          loan: mapLoan(loanFixture),
          history: { status: 'loaded', repayments: [] },
          projection: { status: 'refresh-error', projection: { paysOff: true, payoffDate: '2027-05-15', monthsSaved: 4, interestSaved: 40 } },
        }}
        onBack={jest.fn()}
        onRefresh={onRefresh}
        onRetryProjection={onRetryProjection}
      />,
    )
    expect(view.getByText('Could not refresh. Showing the previous payoff projection.')).toBeOnTheScreen()
    expect(view.getByText('4 months')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryProjection).toHaveBeenCalledTimes(1)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('keeps loan data visible when repayment history is invalid or stale', async () => {
    const loan = mapLoan(loanFixture)
    const invalid = await renderScreen(<LoanDetailScreen state={{ status: 'loaded', loan, history: { status: 'invalid-response' } }} onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(invalid.getByText('€180,000.00')).toBeOnTheScreen()
    expect(invalid.getByRole('alert', { name: /history received could not be verified/ })).toBeOnTheScreen(); invalid.unmount()
    const stale = await renderScreen(<LoanDetailScreen state={{ status: 'loaded', loan, history: { status: 'refresh-error', repayments: mapRepayments({ repayments: [repaymentFixture] }) } }} onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(stale.getByRole('alert', { name: /previously loaded repayment history/ })).toBeOnTheScreen()
  })

  describe('what the loan says about its payment', () => {
    const now = new Date('2026-12-31T10:00:00.000Z')
    const mortgage = { ...loanFixture, annualInterestRateBps: 392, maturityDate: '2052-01-01T00:00:00.000Z', outstandingPrincipal: 142_030, regularPaymentAmount: 600, remainingTermMonthsEstimated: 446, termMonths: 360 }
    const show = async (loan: Partial<typeof loanFixture>) => {
      const state = { status: 'loaded' as const, loan: mapLoan({ ...mortgage, ...loan }, 'unavailable', now), history: { status: 'loaded' as const, repayments: [] } }
      const view = await renderScreen(<LoanDetailScreen state={state} onBack={jest.fn()} onRefresh={jest.fn()} />)
      return { ...view, beyond: view.queryByTestId('loan-payoff-beyond-contract'), belowInterest: view.queryByTestId('loan-payment-below-interest') }
    }

    it('shows the contract term and says when the payment no longer clears the loan by maturity', async () => {
      const view = await show({})
      expect(view.getByText('Remaining term')).toBeOnTheScreen()
      expect(view.getByText('301 months')).toBeOnTheScreen()
      expect(view.queryByText('446 months')).not.toBeOnTheScreen()
      expect(view.beyond).toHaveTextContent(/446 months/)
      expect(view.belowInterest).toBeNull()
    })

    it('is quiet about a healthy loan, whose rounded payment can take two months longer', async () => {
      const view = await show({ remainingTermMonthsEstimated: 303 })
      expect(view.getByText('301 months')).toBeOnTheScreen()
      expect(view.beyond).toBeNull()
      expect(view.belowInterest).toBeNull()
    })

    it('counts a loan created here, without a maturity date, from its opening', async () => {
      const view = await show({ maturityDate: null, openingBalanceDate: '2021-12-10T00:00:00.000Z', regularPaymentAmount: 650, remainingTermMonthsEstimated: 326 })
      expect(view.getByText('Remaining term')).toBeOnTheScreen()
      expect(view.getByText('300 months')).toBeOnTheScreen()
      expect(view.beyond).toHaveTextContent(/326 months/)
    })

    it('does not warn about a closed loan', async () => {
      const view = await show({ status: 'CLOSED' })
      expect(view.beyond).toBeNull()
    })

    it('says that a payment below the interest does not pay the loan off', async () => {
      const view = await show({ regularPaymentAmount: 463.96, remainingTermMonthsEstimated: null })
      expect(view.belowInterest).toHaveTextContent("This payment doesn't cover the interest, so the loan isn't being paid off.")
      expect(view.beyond).toBeNull()
    })
  })

  it('names the asset the loan is secured against among its assumptions, and nothing when there is none', async () => {
    const linked = mapLoan({ ...loanFixture, securedAsset: { key: 9, name: 'Family home', currency: 'EUR', value: 250_000 } })
    const view = await renderScreen(<LoanDetailScreen state={{ status: 'loaded', loan: linked, history: { status: 'loaded', repayments: [] } }} onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(view.getByLabelText('Secured against, Family home')).toBeOnTheScreen()
    await view.unmount()
    const unlinked = await renderScreen(<LoanDetailScreen state={{ status: 'loaded', loan: mapLoan(loanFixture), history: { status: 'loaded', repayments: [] } }} onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(unlinked.queryByLabelText(/^Secured against,/)).not.toBeOnTheScreen()
  })

  it('omits empty savings on the ordinary payoff projection', async () => {
    const view = await renderScreen(<LoanDetailScreen
      state={{ status: 'loaded', loan: mapLoan(loanFixture), history: { status: 'loaded', repayments: [] },
        projection: { status: 'loaded', projection: { paysOff: true, payoffDate: '2027-09-15', monthsSaved: 0, interestSaved: 0 } } }}
      onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(view.queryByText('Months saved')).not.toBeOnTheScreen()
    expect(view.queryByText('Interest saved')).not.toBeOnTheScreen()
  })

  it('shows the projected payoff, months saved and interest saved', async () => {
    const loan = mapLoan(loanFixture)
    const view = await renderScreen(
      <LoanDetailScreen
        state={{
          status: 'loaded',
          loan,
          history: { status: 'loaded', repayments: [] },
          projection: {
            status: 'loaded',
            projection: { paysOff: true, payoffDate: '2027-09-15', monthsSaved: 4, interestSaved: 1234.56 },
          },
        }}
        onBack={jest.fn()}
        onRefresh={jest.fn()}
      />,
    )
    expect(view.getByText('Payoff projection')).toBeOnTheScreen()
    expect(view.getByText('Sep 15, 2027')).toBeOnTheScreen()
    expect(view.getByText('4 months')).toBeOnTheScreen()
    expect(view.getByText('€1,234.56')).toBeOnTheScreen()
  })

  it('does not offer a dead retry for an invalid route id', async () => {
    const view = await renderScreen(<LoanDetailScreen state={{ status: 'invalid-id' }} onBack={jest.fn()} onRefresh={jest.fn()} />)
    expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back to loans' })).toBeOnTheScreen()
  })
})

describe('loan screens with values this build does not know', () => {
  it('renders a loan whose type, status and frequency are new to this build', async () => {
    const response = loansResponseSchema.parse({ loans: [{ ...loanFixture, type: 'CREDIT_LINE', status: 'IN_ARREARS', paymentFrequency: 'WEEKLY', regularPaymentAmount: 100, extra: true }] })
    const view = await renderScreen(<LoansScreen state={{ status: 'loaded', loans: mapLoans(response) }} onOpenLoan={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateLoan={jest.fn()} />)
    expect(view.getByText('Other')).toBeOnTheScreen()
    expect(view.getByText('Status unavailable')).toBeOnTheScreen()
  })
})

describe('reopening a loan', () => {
  const detail = (status: 'ACTIVE' | 'CLOSED' | 'PAID_OFF', onReopen: () => Promise<void>, onRefresh = jest.fn()) => renderScreen(
    <LoanDetailScreen state={{ status: 'loaded', loan: mapLoan({ ...loanFixture, status }), history: { status: 'loaded', repayments: [] } }} onBack={jest.fn()} onRefresh={onRefresh} onReopen={onReopen} />,
  )
  const answer = async (alert: jest.SpyInstance, choice: 'Cancel' | 'Reopen loan') => {
    const buttons = alert.mock.lastCall?.[2] as { text: string; onPress: () => void }[]
    await act(async () => { buttons.find((button) => button.text === choice)!.onPress() })
  }
  let alert: jest.SpyInstance
  beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined) })
  afterEach(() => { alert.mockRestore() })

  it('is offered on a closed or paid-off loan only, and asks first', async () => {
    const onReopen = jest.fn().mockResolvedValue(undefined)
    const active = await detail('ACTIVE', onReopen)
    expect(active.queryByRole('button', { name: 'Reopen loan' })).not.toBeOnTheScreen()
    await active.unmount()
    for (const status of ['CLOSED', 'PAID_OFF'] as const) {
      onReopen.mockClear()
      const view = await detail(status, onReopen)
      await fireEvent.press(view.getByRole('button', { name: 'Reopen loan' }))
      await answer(alert, 'Cancel')
      expect(onReopen).not.toHaveBeenCalled()
      await fireEvent.press(view.getByRole('button', { name: 'Reopen loan' }))
      await answer(alert, 'Reopen loan')
      expect(onReopen).toHaveBeenCalledTimes(1)
      await view.unmount()
    }
  })

  it('says why it failed, and offers a refresh when the result is unknown', async () => {
    const onRefresh = jest.fn()
    const onReopen = jest.fn().mockRejectedValueOnce(new ApiError('household-read-only', 403)).mockRejectedValueOnce(new ApiError('network'))
    const view = await detail('CLOSED', onReopen, onRefresh)
    const attempt = async () => { await fireEvent.press(view.getByRole('button', { name: 'Reopen loan' })); await answer(alert, 'Reopen loan') }

    await attempt()
    expect(view.getByRole('alert', { name: 'You have view-only access to this household, so nothing was changed. Ask an owner or admin if you need to make changes.' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Refresh loan data' })).not.toBeOnTheScreen()
    await attempt()
    expect(view.getByRole('alert', { name: /could not confirm/ })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Refresh loan data' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('alert', { name: /could not confirm/ })).not.toBeOnTheScreen()
  })
})
