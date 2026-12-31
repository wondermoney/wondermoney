import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { createQueryClient } from '@/lib/query/query-client'

import { LoanDetailRoute } from './loan-detail-route'
import { loanFixture, repaymentCandidateFixture, repaymentFixture } from './test-fixtures'

/** The server's principal for the linked repayment. */
let mockPrincipal = 645
/** Set to hold the reads that follow a write, by the last part of their path. */
const mockHeld = new Map<string, (failure?: Error) => void>()
let mockHold = false
let mockLoan = loanFixture
/** The API's projection, or null for one that can't be read. */
let mockProjection: { aheadOrBehindMonths: number } | null = null
const mockRead = jest.fn(async ({ path }: { path: string }): Promise<unknown> => {
  const name = path.split('?')[0].split('/').at(-1)!
  if (mockHold) await new Promise<void>((resolve, reject) => { mockHeld.set(name, (failure) => { if (failure) reject(failure); else resolve() }) })
  if (name === 'rate-periods') return { ratePeriods: [{ loanRatePeriodKey: 3, effectiveDate: '2026-03-01', annualInterestRateBps: 425 }] }
  if (name === 'schedule') return { schedule: { totalPaid: 105, totalInterest: 5, rows: [
    { number: 1, date: '2026-04-01', payment: 105, interest: 5, principal: 100, endingBalance: 900, paid: true },
  ] } }
  if (name === 'adjustments') return { adjustments: [] }
  if (name === 'repayments') return { repayments: [{ ...repaymentFixture, principalAmount: mockPrincipal, totalPaymentAmount: mockPrincipal + 305 }] }
  if (name === 'repayment-candidates') return { candidates: [repaymentCandidateFixture] }
  if (name === 'projection') {
    if (!mockProjection) throw new ApiError('http', 500)
    return { projection: mockProjection }
  }
  return { loan: mockLoan }
})
const mockWrite = jest.fn(async (_endpoint: unknown, options: { body: { principalAmount: number }; commit: (value: unknown) => void }) => {
  mockPrincipal = options.body.principalAmount
  mockHold = true
  options.commit(undefined)
})
let mockAccess = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess }) }))
const mockRuntime = { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: jest.fn() }) }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => ({ loanId: '7' }), usePreventRemove: () => undefined }))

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
    mockProjection = null
    client = createQueryClient()
    const i18n = await initMobileI18n('en')
    route = () => <I18nextProvider i18n={i18n}><QueryClientProvider client={client}><LoanDetailRoute /></QueryClientProvider></I18nextProvider>
    await render(route())
    await waitFor(() => expect(button('Balance adjustments')).toBeEnabled())
  })
  afterEach(async () => { await screen.unmount(); client.clear() })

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
    expect(await screen.findByText(/Mar 1, 2026.*4.25%/)).toBeOnTheScreen()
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

  it('shows the payment split and balance, including paid status', async () => {
    await fireEvent.press(button('Amortization schedule'))
    expect(await screen.findByText(/Apr 1, 2026.*€105.00.*Paid/)).toBeOnTheScreen()
    expect(screen.getByText('Balance €900.00')).toBeOnTheScreen()
    expect(screen.getByText(/Principal €100.00.*Interest €5.00/)).toBeOnTheScreen()
  })

  it('shows previous rates and adds a new one in basis points', async () => {
    await fireEvent.press(button('Rate history'))
    expect(await screen.findByText(/Mar 1, 2026.*4.25%/)).toBeOnTheScreen()
    await fireEvent.press(button('Add rate change'))
    await fireEvent.changeText(screen.getByLabelText('Effective date'), '2026-03-02')
    await fireEvent.changeText(screen.getByLabelText('Annual interest rate'), '3.25')
    mockWrite.mockImplementationOnce(async (_, options) => { options.commit(undefined) })
    await fireEvent.press(button('Save rate change'))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: expect.stringContaining('/v1/loan/7/rate-periods') }),
      expect.objectContaining({ body: { annualInterestRateBps: 325, effectiveDate: '2026-03-02' } }),
    ))
  })

  it('uses the extra monthly payment in a new projection request', async () => {
    await fireEvent.changeText(screen.getByLabelText('Extra monthly payment'), '25.50')
    await fireEvent.press(button('Preview'))
    await waitFor(() => expect(mockRead.mock.calls.some(([{ path }]) => path.includes('projection?extra=25.5'))).toBe(true))
  })
})
