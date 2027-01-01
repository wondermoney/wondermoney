import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { RefreshControl, type RefreshControlProps } from 'react-native'

import { formatIsoDate } from '@/components/ui/date-field'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { createQueryClient } from '@/lib/query/query-client'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import { LoanDetailRoute } from './loan-detail-route'
import type { LoanProjectionDto } from './loans-contract'
import { loanFixture, repaymentCandidateFixture, repaymentFixture } from './test-fixtures'

/** The server's principal for the linked repayment. */
let mockPrincipal = 645
/** Set to hold the reads that follow a write, by the last part of their path. */
const mockHeld = new Map<string, (failure?: Error) => void>()
let mockHold = false
let mockLoan = loanFixture
/** The API's projection, or null for one that can't be read. */
let mockProjection: Partial<LoanProjectionDto> | null = null
/** The API's projection once an extra payment is previewed. */
let mockExtraProjection: Partial<LoanProjectionDto> | null = null
/** Set to refuse the next reads of the open history panel. */
let mockHistoryFailure: ApiError | null = null
let mockRates = [{ loanRatePeriodKey: 3, effectiveDate: '2026-03-01', annualInterestRateBps: 425 }]
const mockRead = jest.fn(async ({ path }: { path: string }): Promise<unknown> => {
  const name = path.split('?')[0].split('/').at(-1)!
  if (mockHold) await new Promise<void>((resolve, reject) => { mockHeld.set(name, (failure) => { if (failure) reject(failure); else resolve() }) })
  if (mockHistoryFailure && ['adjustments', 'rate-periods', 'schedule'].includes(name)) throw mockHistoryFailure
  if (name === 'rate-periods') return { ratePeriods: mockRates }
  if (name === 'schedule') return { schedule: { totalPaid: 105, totalInterest: 5, rows: [
    { number: 1, date: '2026-04-01', payment: 105, interest: 5, principal: 100, endingBalance: 900, paid: true },
  ] } }
  if (name === 'adjustments') return { adjustments: [] }
  if (name === 'repayments') return { repayments: [{ ...repaymentFixture, principalAmount: mockPrincipal, totalPaymentAmount: mockPrincipal + 305 }] }
  if (name === 'repayment-candidates') return { candidates: [repaymentCandidateFixture] }
  if (name === 'projection') {
    const projection = path.includes('extra=') ? mockExtraProjection : mockProjection
    if (!projection) throw new ApiError('http', 500)
    return { projection }
  }
  return { loan: mockLoan }
})
const mockWrite = jest.fn(async (_endpoint: unknown, options: { body: { principalAmount: number }; commit: (value: unknown) => void }) => {
  mockPrincipal = options.body.principalAmount
  mockHold = true
  options.commit(undefined)
})
let mockAccess = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: jest.fn() }) }))
const mockRuntime = { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: jest.fn() }) }))
const mockReplace = jest.fn()
let mockPrevented = false
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: mockReplace }), useLocalSearchParams: () => ({ loanId: '7' }), usePreventRemove: (prevented: boolean) => { mockPrevented = prevented; return () => undefined } }))

const button = (name: string) => screen.getByRole('button', { name })
const answer = (name: string, failure?: Error) => act(async () => { mockHeld.get(name)!(failure) })

describe('a loan after its repayment was edited', () => {
  let client: QueryClient
  beforeEach(async () => {
    mockPrincipal = 645
    mockHold = false
    mockHeld.clear()
    client = createQueryClient()
    const i18n = await initMobileI18n('en')
    await render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}><LoanDetailRoute /></QueryClientProvider></I18nextProvider>)
    await waitFor(() => expect(button('Edit allocation')).toBeEnabled())
    await fireEvent.press(button('Edit allocation'))
    await fireEvent.changeText(screen.getByLabelText('Principal'), '600')
    await fireEvent.changeText(screen.getByLabelText('Total payment'), '905')
    await fireEvent.press(button('Review allocation'))
    await fireEvent.press(button('Confirm change'))
  })
  afterEach(async () => { await screen.unmount(); client.clear() })

  const expectLocked = () => {
    for (const name of ['Edit allocation', 'Unlink', 'Review candidate']) expect(button(name)).toBeDisabled()
  }

  it('closes the form at once and opens the next edit on the new values', async () => {
    expect(screen.queryByLabelText('Principal')).toBeNull()
    expectLocked()
    await answer('repayments')
    expectLocked()
    await answer('repayment-candidates')

    await waitFor(() => expect(button('Edit allocation')).toBeEnabled())
    expect(button('Unlink')).toBeEnabled()
    expect(button('Review candidate')).toBeEnabled()
    await fireEvent.press(button('Edit allocation'))
    expect(screen.getByLabelText('Principal')).toHaveProp('value', '600')
  })

  it('unlocks when the reads after it fail', async () => {
    expectLocked()
    await answer('repayments', new ApiError('network'))
    await answer('repayment-candidates', new ApiError('network'))
    await waitFor(() => expect(button('Edit allocation')).toBeEnabled())
    expect(button('Unlink')).toBeEnabled()
  })
})

describe('the warning about a payment that is too low', () => {
  let client: QueryClient
  beforeEach(async () => {
    mockHold = true
    mockHeld.clear()
    mockLoan = { ...loanFixture, maturityDate: null, openingBalanceDate: '2024-01-01', remainingTermMonthsEstimated: 900 }
    client = createQueryClient()
    const i18n = await initMobileI18n('en')
    await render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}><LoanDetailRoute /></QueryClientProvider></I18nextProvider>)
    await answer('7')
    expect(await screen.findByText('Remaining term')).toBeOnTheScreen()
  })
  afterEach(async () => { await screen.unmount(); client.clear(); mockHold = false; mockLoan = loanFixture; mockProjection = null })

  const warning = () => screen.queryByTestId('loan-payoff-beyond-contract')

  it('waits for the projection, and never shows when a coming rate change brings the loan back in time', async () => {
    mockProjection = { aheadOrBehindMonths: -2 }
    expect(warning()).toBeNull()
    await answer('projection')
    await waitFor(() => expect(screen.queryByLabelText('Loading payoff projection')).toBeNull())
    expect(warning()).toBeNull()
  })

  it('shows once the projection puts the end past the term', async () => {
    mockProjection = { aheadOrBehindMonths: -3 }
    expect(warning()).toBeNull()
    await answer('projection')
    expect(await screen.findByTestId('loan-payoff-beyond-contract')).toHaveTextContent(/900 months/)
  })

  it('shows when there is no projection to read', async () => {
    await answer('projection')
    expect(await screen.findByTestId('loan-payoff-beyond-contract')).toHaveTextContent(/900 months/)
  })
})

describe('loan tools', () => {
  let client: QueryClient
  let route: () => React.ReactElement

  beforeEach(async () => {
    mockHold = false
    mockAccess = 'allowed'
    mockRuntime.epochId = 7
    mockLoan = loanFixture
    mockProjection = { paysOff: true, payoffDate: '2033-08-15', aheadOrBehindMonths: 20, contractInterest: 0, totalInterest: 0, monthsSaved: 0, interestSaved: 0 }
    mockExtraProjection = null
    mockHistoryFailure = null
    mockRates = [{ loanRatePeriodKey: 3, effectiveDate: '2026-03-01', annualInterestRateBps: 425 }]
    mockWrite.mockClear()
    client = createQueryClient()
    const i18n = await initMobileI18n('en')
    route = () => <I18nextProvider i18n={i18n}><QueryClientProvider client={client}><LoanDetailRoute /></QueryClientProvider></I18nextProvider>
    await render(route())
    await waitFor(() => expect(button('Balance adjustments')).toBeEnabled())
  })
  afterEach(async () => { await screen.unmount(); client.clear() })

  it.each(['checking', 'refused'])('only reads the loan and its repayments while the role is %s', async (access) => {
    const changes = { name: /Edit|Reopen|Link|Unlink|Review candidate/ }
    expect(screen.getAllByRole('button', changes)).not.toHaveLength(0)
    await screen.unmount()
    mockAccess = access
    for (const status of ['ACTIVE', 'CLOSED'] as const) {
      mockLoan = { ...loanFixture, status }
      client.clear()
      await render(route())
      expect(await screen.findByRole('header', { name: 'Repayments' })).toBeOnTheScreen()
      expect(screen.queryAllByRole('button', changes)).toHaveLength(0)
      await screen.unmount()
    }
    await render(route())
  })

  it('drops the open draft after a session change, and shows history alone for viewers', async () => {
    await fireEvent.press(button('Balance adjustments'))
    await fireEvent.press(await screen.findByRole('button', { name: 'Add adjustment' }))
    await fireEvent.changeText(screen.getByLabelText('Balance on this date'), '850')
    mockRuntime.epochId = 8
    await screen.rerender(route())
    await screen.findByRole('button', { name: 'Balance adjustments' })
    expect(screen.queryByLabelText('Balance on this date')).toBeNull()
    mockAccess = 'refused'
    await screen.rerender(route())
    await fireEvent.press(button('Rate history'))
    expect(await screen.findByText('Mar 1, 2026 · 4.25%')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Add rate change' })).toBeNull()
  })

  it('records an exact lender balance and refreshes the current loan', async () => {
    await fireEvent.press(button('Balance adjustments'))
    await fireEvent.press(await screen.findByRole('button', { name: 'Add adjustment' }))
    const field = screen.getByLabelText('Balance on this date')
    await fireEvent.changeText(field, '12.123')
    expect(button('Save adjustment')).toBeDisabled()
    await fireEvent.changeText(field, '0')
    await fireEvent.changeText(screen.getByLabelText('Effective date'), '2026-03-01')
    mockWrite.mockImplementationOnce(async (_, options) => { options.commit(undefined) })
    mockRead.mockClear()
    await fireEvent.press(button('Save adjustment'))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: expect.stringContaining('/v1/loan/7/adjustments') }),
      expect.objectContaining({ body: { type: 'BALANCE_CORRECTION', amount: 0, effectiveDate: '2026-03-01' } }),
    ))
    expect(mockRead.mock.calls.some(([{ path }]) => path.split('?')[0] === '/v1/loan/7')).toBe(true)
  })

  it('asks before a typed lender balance is lost, on Cancel and when the loan is left', async () => {
    const add = async () => fireEvent.press(await screen.findByRole('button', { name: 'Add adjustment' }))
    const cancel = () => fireEvent.press(button('Cancel'))
    const isOpen = () => screen.queryByLabelText('Balance on this date') !== null
    await fireEvent.press(button('Balance adjustments'))
    await add()
    await expectClosedAtOnce(cancel, isOpen)
    await add()
    expect(mockPrevented).toBe(false)
    await fireEvent.changeText(screen.getByLabelText('Balance on this date'), '850')
    expect(mockPrevented).toBe(true)
    await expectAskedBeforeClosing(() => fireEvent.press(button('Back to loans')), () => mockReplace.mock.calls.length === 0)
    expect(mockReplace).toHaveBeenCalledWith('/loans')
    await expectAskedBeforeClosing(cancel, isOpen)
  })

  it('shows the payment split and balance, including paid status', async () => {
    await fireEvent.press(button('Amortization schedule'))
    expect(await screen.findByText(/Apr 1, 2026.*€105.00.*Paid/)).toBeOnTheScreen()
    expect(screen.getByText('Balance €900.00')).toBeOnTheScreen()
    expect(screen.getByText(/Principal €100.00.*Interest €5.00/)).toBeOnTheScreen()
  })

  it('shows previous rates and adds a new one in basis points', async () => {
    await fireEvent.press(button('Rate history'))
    expect(await screen.findByText('Mar 1, 2026 · 4.25%')).toBeOnTheScreen()
    await fireEvent.press(button('Add rate change'))
    await fireEvent.changeText(screen.getByLabelText('Effective date'), '2026-03-02')
    await fireEvent.changeText(screen.getByLabelText('Annual interest rate'), '3.25')
    mockWrite.mockImplementationOnce(async (_, options) => { options.commit(undefined) })
    await fireEvent.press(button('Save rate change'))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: expect.stringContaining('/v1/loan/7/rate-periods') }),
      expect.objectContaining({ body: { annualInterestRateBps: 325, effectiveDate: '2026-03-02' } }),
    ))
    await waitFor(() => expect(screen.queryByLabelText('Annual interest rate')).toBeNull())
  })

  // A new 10,000 loan at 0% over 100 months: the savings are against the regular payment's own payoff.
  it.each([
    { regular: '125', extra: '125', monthsSaved: 40, aheadOrBehindMonths: 60 },
    { regular: '80', extra: '5', monthsSaved: 7, aheadOrBehindMonths: -18 },
  ])('previews $extra on top of a regular payment of $regular as $monthsSaved months saved', async ({ extra, ...projection }) => {
    expect(await screen.findByLabelText('Projected payoff, Aug 15, 2033')).toBeOnTheScreen()
    expect(screen.queryByText('Months saved')).toBeNull()
    mockExtraProjection = { ...mockProjection, ...projection, payoffDate: '2030-04-15' }
    await fireEvent.changeText(screen.getByLabelText('Extra monthly payment'), extra)
    await fireEvent.press(button('Preview'))
    expect(await screen.findByLabelText(`Months saved, ${projection.monthsSaved} months`)).toBeOnTheScreen()
    expect(screen.getByLabelText('Projected payoff, Apr 15, 2030')).toBeOnTheScreen()
    expect(mockRead.mock.calls.some(([{ path }]) => path.includes(`projection?extra=${extra}`))).toBe(true)
    // At 0% there is no interest to save, so the row has nothing to say.
    expect(screen.queryByText('Interest saved')).toBeNull()
  })

  it('shows the interest the extra payment saves', async () => {
    mockExtraProjection = { ...mockProjection, contractInterest: 900, totalInterest: 400, monthsSaved: 3, interestSaved: 120.5 }
    await fireEvent.changeText(screen.getByLabelText('Extra monthly payment'), '25.50')
    await fireEvent.press(button('Preview'))
    expect(await screen.findByLabelText('Interest saved, €120.50')).toBeOnTheScreen()
  })

  it('rounds a rate with three decimals to basis points, and still refuses one above 100%', async () => {
    await fireEvent.press(button('Rate history'))
    await fireEvent.press(await screen.findByRole('button', { name: 'Add rate change' }))
    await fireEvent.changeText(screen.getByLabelText('Effective date'), '2026-03-02')
    const field = screen.getByLabelText('Annual interest rate')
    await fireEvent.changeText(field, '100.001')
    expect(screen.getByText('Rate must be between 0 and 100%.')).toBeOnTheScreen()
    expect(button('Save rate change')).toBeDisabled()
    await fireEvent.changeText(field, '3.125')
    expect(screen.queryByText('Rate must be between 0 and 100%.')).toBeNull()
    mockWrite.mockImplementationOnce(async (_, options) => { options.commit(undefined) })
    await fireEvent.press(button('Save rate change'))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ body: { annualInterestRateBps: 313, effectiveDate: '2026-03-02' } }),
    ))
  })

  const addRate = async () => {
    await fireEvent.press(button('Rate history'))
    await fireEvent.press(await screen.findByRole('button', { name: 'Add rate change' }))
    await fireEvent.changeText(screen.getByLabelText('Effective date'), '2026-03-01')
    await fireEvent.changeText(screen.getByLabelText('Annual interest rate'), '3')
    await fireEvent.press(button('Save rate change'))
  }

  // An older server sends only the code of the status.
  it.each(['loan_rate_date_taken', 'conflict'])('says that a date already has a rate (%s), and keeps the form', async (serverCode) => {
    mockWrite.mockRejectedValueOnce(new ApiError('http', 409, { serverCode }))
    await addRate()
    expect(await screen.findByText('There is already a rate for this date. Choose another date.')).toBeOnTheScreen()
    expect(screen.getByLabelText('Annual interest rate')).toHaveProp('value', '3')
  })

  it('says once that an unanswered change may be saved, with a button that reads the loan again', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    await addRate()
    expect(await screen.findByText("It isn't known whether your changes were saved. Refresh the loan before you save again.")).toBeOnTheScreen()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    await fireEvent.press(button('Refresh loan data'))
    await waitFor(() => expect(button('Add rate change')).toBeEnabled())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(mockWrite).toHaveBeenCalledTimes(1)
  })

  it('says that the loan was closed meanwhile, and reads it again', async () => {
    mockWrite.mockImplementationOnce(async () => {
      mockLoan = { ...loanFixture, status: 'CLOSED' }
      throw new ApiError('http', 409, { serverCode: 'loan_closed' })
    })
    await addRate()
    expect(await screen.findByText('This loan is closed or paid off. Reopen it to make changes.')).toBeOnTheScreen()
    expect(button('Reopen loan')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Add rate change' })).toBeNull()
  })

  it.each(['loan_balance_below_zero', 'bad_request'])('starts an adjustment on today, and says when it would take the balance below zero (%s)', async (serverCode) => {
    const today = formatIsoDate(new Date())
    await fireEvent.press(button('Balance adjustments'))
    await fireEvent.press(await screen.findByRole('button', { name: 'Add adjustment' }))
    await fireEvent.changeText(screen.getByLabelText('Balance on this date'), '10')
    mockWrite.mockRejectedValueOnce(new ApiError('http', 400, { serverCode }))
    await fireEvent.press(button('Save adjustment'))
    expect(await screen.findByText(/would take the balance below zero/)).toBeOnTheScreen()
    expect(mockWrite).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: { type: 'BALANCE_CORRECTION', amount: 10, effectiveDate: today } }))
  })

  // The preset's RefreshControl renders without its props; it keeps the last one mounted instead.
  const pullToRefresh = () => act(async () => { (RefreshControl as unknown as { latestRef: { props: RefreshControlProps } }).latestRef.props.onRefresh!() })

  it('pull to refresh reads the open history again, and a failed read keeps the draft', async () => {
    await fireEvent.press(button('Rate history'))
    await screen.findByText('Mar 1, 2026 · 4.25%')
    mockRates = [{ loanRatePeriodKey: 4, effectiveDate: '2026-05-01', annualInterestRateBps: 500 }]
    await pullToRefresh()
    expect(await screen.findByText('May 1, 2026 · 5.00%')).toBeOnTheScreen()

    await fireEvent.press(button('Add rate change'))
    await fireEvent.changeText(screen.getByLabelText('Annual interest rate'), '3')
    mockHistoryFailure = new ApiError('network')
    await pullToRefresh()
    expect(await screen.findByText('Could not load rate history.')).toBeOnTheScreen()
    expect(screen.getByLabelText('Annual interest rate')).toHaveProp('value', '3')
  })
})
