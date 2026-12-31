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
