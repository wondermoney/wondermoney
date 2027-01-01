import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { transactionFixture } from '@/features/transactions/test-fixtures'
import type { TransactionDto } from '@/features/transactions/transactions-contract'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { FundFromGoalScreen } from './fund-from-goal-screen'
import { canFundFromGoal, fundableAmounts } from './fundable-amounts'
import type { GoalListItemDto } from './goals-contract'
import { goalActivityKey } from './query-keys'
import { goalFixture } from './test-fixtures'
import { LEFT_TO_PAY_TIMEOUT_MS } from './use-goal-left-to-pay'

const mockRead = jest.fn()
const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => {
  const useProductRuntime = () => ({ runtime: { epochId: 8, apiClient: { read: (endpoint: unknown) => mockRead(endpoint), write: (endpoint: unknown, options: unknown) => mockWrite(endpoint, options) } }, blockAccess: jest.fn() })
  return { useOptionalProductRuntime: useProductRuntime, useProductRuntime }
})

const expense = (overrides: Partial<TransactionDto> = {}) => mapTransactions({ transactions: [{ ...transactionFixture, settlementAmount: -50, appuserSettlementAmount: -50, ...overrides }] })[0]!
/** Paid from a dollar account by someone whose main currency is the euro. */
const dollars = { accountKey: { accountKey: 7, accountName: 'Travel', currencyKey: { code: 'USD' } }, settlementCurrencyKey: { code: 'USD' }, settlementAmount: -55, appuserSettlementAmount: -50 }
const goal = (goalKey: number, name: string, overrides: Partial<GoalListItemDto> = {}): GoalListItemDto => ({ ...goalFixture, goalKey, name, ...overrides })
const holding = (availableAmount: number) => ({ summary: { ...goalFixture.summary, availableAmount } })

const remaining = (amounts: Record<string, number>, isComplete = true) => ({ amounts: Object.entries(amounts).map(([currency, max]) => ({ currency, max })), isComplete })

const onClose = jest.fn()
const onOpenGoals = jest.fn()
const open = async (goals: GoalListItemDto[], transaction = expense(), activities: () => object[] = () => [], left: () => object | Promise<object> = () => { throw new ApiError('http', 400) }) => {
  mockRead.mockImplementation(async ({ path }: { path: string }) => (path === '/v1/goals/left-to-pay?transactionKey=41' ? await left() : path.includes('/activity') ? { activities: activities(), limit: 25, offset: 0, total: 0 } : { goals }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } } })
  client.setQueryData(goalActivityKey(8, 3), {})
  const i18n = await initMobileI18n('en')
  await render(
    <QueryClientProvider client={client}><I18nextProvider i18n={i18n}>
      <FundFromGoalScreen locale="en" onClose={onClose} onOpenGoals={onOpenGoals} transaction={transaction} />
    </I18nextProvider></QueryClientProvider>,
  )
  return client
}
const amount = (value: string) => fireEvent.changeText(screen.getByLabelText(/^Amount/), value)
const submit = () => screen.getByRole('button', { name: 'Fund transaction' })
const pay = async (value: string) => { await amount(value); await fireEvent.press(submit()) }

beforeEach(() => { mockRead.mockReset(); mockWrite.mockReset(); onClose.mockReset(); onOpenGoals.mockReset() })

describe('what goals can pay of an expense', () => {
  it('is its converted amount and the one in its account’s currency, each once', () => {
    expect(fundableAmounts(expense())).toEqual([{ currency: 'EUR', max: 50 }])
    expect(fundableAmounts(expense(dollars))).toEqual([{ currency: 'EUR', max: 50 }, { currency: 'USD', max: 55 }])
  })

  it('follows an edited amount', () => {
    expect(fundableAmounts(expense({ ...dollars, editedSettlementAmount: -40 }))).toContainEqual({ currency: 'USD', max: 40 })
  })

  it('leaves out an amount that waits for a rate, and everything of money in', () => {
    expect(fundableAmounts(expense({ ...dollars, appuserSettlementAmount: null, fxStatus: 'missing' }))).toEqual([{ currency: 'USD', max: 55 }])
    expect(fundableAmounts(expense({ settlementCurrencyKey: { code: 'JPY' }, settlementAmount: -900, appuserSettlementAmount: null, fxStatus: 'missing' }))).toEqual([])
    expect(fundableAmounts(expense({ settlementAmount: 50, appuserSettlementAmount: 50 }))).toEqual([])
  })

  it('is offered on money out only, and not on an opening balance', () => {
    expect(canFundFromGoal(expense())).toBe(true)
    expect(canFundFromGoal(expense({ settlementAmount: 50, appuserSettlementAmount: 50 }))).toBe(false)
    expect(canFundFromGoal(expense({ transactionKey: -7 }))).toBe(false)
  })
})

describe('FundFromGoalScreen', () => {
  it('starts from the first active goal, pays from the chosen one and closes', async () => {
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit() })
    const client = await open([goal(2, 'Old car', { status: 'archived' }), goal(5, 'Paused', { status: 'paused' }), goal(3, 'Reserve'), goal(4, 'Holiday')])
    await screen.findByRole('button', { name: 'Goal, Reserve' })
    await fireEvent.press(screen.getByRole('button', { name: 'Goal, Reserve' }))
    expect(screen.getAllByRole('radio').map((item) => item.props.accessibilityLabel)).toEqual(['Paused', 'Reserve', 'Holiday'])
    await fireEvent.press(screen.getByRole('radio', { name: 'Reserve' }))
    await pay('12.50')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0]![0]).toMatchObject({ method: 'POST', path: '/v1/goals/3/fund-transaction' })
    expect(mockWrite.mock.calls[0]![1]).toMatchObject({ body: { amount: 12.5, transactionKey: 41 }, requestKey: expect.any(String) })
    expect(client.getQueryState(goalActivityKey(8, 3))?.isInvalidated).toBe(true)
  })

  it('takes no more than the goal holds or the expense costs, and no part of a cent', async () => {
    await open([goal(3, 'Reserve', holding(30.019)), goal(4, 'Holiday', holding(600))])
    await screen.findByText('Available to fund: €30.01')
    await amount('30.02')
    expect(screen.getByText('Amount cannot exceed €30.01.')).toBeOnTheScreen()
    expect(submit()).toBeDisabled()
    await amount('0')
    expect(screen.getByText('Amount must be greater than 0.')).toBeOnTheScreen()
    await amount('1.005')
    expect(screen.getByText('Enter an amount above zero. The smallest unit is €0.01')).toBeOnTheScreen()
    await amount('30.01')
    expect(submit()).toBeEnabled()
    await fireEvent.press(screen.getByRole('button', { name: 'Goal, Reserve' }))
    await fireEvent.press(screen.getByRole('radio', { name: 'Holiday' }))
    expect(screen.queryByText('Available to fund: €30.01')).not.toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('offers only goals that can pay in their own currency, and says which', async () => {
    await open([goal(3, 'Pounds', { currencyCode: 'GBP' }), goal(4, 'Trip', { currencyCode: 'USD' })], expense(dollars))
    await screen.findByRole('button', { name: 'Goal, Trip · USD' })
    expect(screen.getByLabelText('Amount (USD)')).toBeOnTheScreen()
    expect(screen.getByText('Available to fund: $55.00')).toBeOnTheScreen()
    expect(screen.getByText('Only goals in EUR or USD can fund this transaction.')).toBeOnTheScreen()
  })

  it('shows what goals left of the expense, in the goal’s currency', async () => {
    await open([goal(4, 'Trip', { currencyCode: 'USD', ...holding(600) })], expense(dollars), undefined, () => remaining({ EUR: 30, USD: 33 }))
    await screen.findByText('Available to fund: $33.00')
    await amount('33.01')
    expect(screen.getByText('Amount cannot exceed $33.00.')).toBeOnTheScreen()
    expect(submit()).toBeDisabled()
  })

  it.each([
    ['goals already pay for all of it', true, 'Goals already pay for this transaction. There is nothing left to fund.'],
    ['nothing is left', false, 'There is nothing left of this transaction for this goal to fund.'],
  ])('says that %s instead of offering the form', async (_what, isComplete, text) => {
    await open([goal(3, 'Reserve')], expense(), undefined, () => remaining({ EUR: 0 }, isComplete))
    await screen.findByText(text)
    expect(screen.queryByLabelText(/^Amount/)).not.toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Fund transaction' })).not.toBeOnTheScreen()
  })

  it('reads again what is left when something else was paid meanwhile', async () => {
    let max = 50
    await open([goal(3, 'Reserve', holding(600))], expense(), undefined, () => remaining({ EUR: max }))
    await screen.findByText('Available to fund: €50.00')
    max = 20
    mockWrite.mockRejectedValue(new ApiError('http', 400, { serverCode: 'goal_funding_exceeds_transaction', max, currency: 'EUR' }))
    await pay('25')
    expect(await screen.findByText('That is more than is left to fund. This goal can pay up to €20.00.')).toBeOnTheScreen()
    await amount('20')
    expect(await screen.findByText('Available to fund: €20.00')).toBeOnTheScreen()
  })

  it('goes on with the whole amount when what is left takes too long, and keeps the form when it asks again', async () => {
    jest.useFakeTimers()
    try {
      await open([goal(3, 'Reserve', holding(600))], expense(), undefined, () => new Promise(() => {}))
      await act(async () => { await jest.advanceTimersByTimeAsync(LEFT_TO_PAY_TIMEOUT_MS - 1_000) })
      expect(screen.queryByLabelText('Amount')).not.toBeOnTheScreen()
      await act(async () => { await jest.advanceTimersByTimeAsync(1_100) })
      expect(screen.getByText('Available to fund: €50.00')).toBeOnTheScreen()

      mockWrite.mockRejectedValue(new ApiError('http', 400, { serverCode: 'goal_funding_exceeds_transaction', max: 20, currency: 'EUR' }))
      await pay('25')
      await act(async () => { await jest.advanceTimersByTimeAsync(100) })
      expect(screen.getByText('That is more than is left to fund. This goal can pay up to €20.00.')).toBeOnTheScreen()
      expect(screen.getByLabelText('Amount')).toHaveProp('value', '25')
    } finally {
      jest.useRealTimers()
    }
  })

  it('says why nothing can be paid: no amount yet, or no goal', async () => {
    await open([goal(3, 'Reserve')], expense({ settlementCurrencyKey: { code: 'JPY' }, appuserSettlementAmount: null, fxStatus: 'missing' }))
    expect(screen.getByText(/can't be funded yet/)).toBeOnTheScreen()
    expect(screen.queryByLabelText(/^Amount/)).not.toBeOnTheScreen()
  })

  it('leads to the goals when there is none to pay from', async () => {
    await open([goal(2, 'Old car', { status: 'archived' })])
    await fireEvent.press(await screen.findByRole('button', { name: 'Create goal' }))
    expect(onOpenGoals).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ serverCode: 'goal_currency_not_payable' }, "This transaction has no amount in EUR, so this goal can't fund it."],
    [{ serverCode: 'goal_funding_exceeds_transaction', max: 20, currency: 'EUR' }, 'That is more than is left to fund. This goal can pay up to €20.00.'],
    [{ serverCode: 'goal_funding_exceeds_transaction', max: 0, currency: 'EUR' }, 'There is nothing left of this transaction for this goal to fund.'],
    [{}, "Your change wasn't saved. Check the goal and try again"],
  ])('words the refusal %j as web does and keeps what was typed', async (reason, text) => {
    mockWrite.mockRejectedValue(new ApiError('http', 400, reason))
    await open([goal(3, 'Reserve')])
    await screen.findByRole('button', { name: 'Goal, Reserve' })
    await pay('25')
    expect(await screen.findByText(text)).toBeOnTheScreen()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Amount')).toHaveProp('value', '25')
  })

  it('without an answer looks for a payment that still stands before it pays again', async () => {
    mockWrite.mockRejectedValue(new ApiError('network'))
    const entry = { goalActivityKey: 1, type: 'spent_from_goal', amount: 25, transactionKey: 41 }
    let activities: object[] = []
    await open([goal(3, 'Reserve')], expense(), () => activities)
    await screen.findByRole('button', { name: 'Goal, Reserve' })
    await pay('25')
    const check = await screen.findByRole('button', { name: 'Check now' })
    activities = [{ ...entry, goalTransactionFundingKey: null }, { ...entry, goalActivityKey: 2, transactionKey: 42, goalTransactionFundingKey: 6 }]
    await fireEvent.press(check)
    expect(await screen.findByText("We didn't find it")).toBeOnTheScreen()
    await fireEvent.press(submit())
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1]![1].requestKey).toBe(mockWrite.mock.calls[0]![1].requestKey)
    activities = [{ ...entry, goalActivityKey: 3, goalTransactionFundingKey: 7 }]
    await fireEvent.press(await screen.findByRole('button', { name: 'Check now' }))
    expect(await screen.findByText("It's already there")).toBeOnTheScreen()
    await act(async () => undefined)
  })

  it('without an answer doesn’t take a payment from before for the one it sent', async () => {
    mockWrite.mockRejectedValue(new ApiError('network'))
    const entry = { type: 'spent_from_goal', amount: 25, transactionKey: 41 }
    let activities: object[] = [{ ...entry, goalActivityKey: 1, goalTransactionFundingKey: 6 }]
    await open([goal(3, 'Reserve')], expense(), () => activities)
    await screen.findByRole('button', { name: 'Goal, Reserve' })
    await pay('25')
    await fireEvent.press(await screen.findByRole('button', { name: 'Check now' }))
    expect(await screen.findByText("We didn't find it")).toBeOnTheScreen()
    // It arrives after all, before the form sends it again.
    activities = [{ ...entry, goalActivityKey: 2, goalTransactionFundingKey: 7 }, ...activities]
    await fireEvent.press(submit())
    await fireEvent.press(await screen.findByRole('button', { name: 'Check now' }))
    expect(await screen.findByText("It's already there")).toBeOnTheScreen()
    // The next one is a second payment: the first is now one from before.
    await fireEvent.press(submit())
    await fireEvent.press(await screen.findByRole('button', { name: 'Check now' }))
    expect(await screen.findByText("We didn't find it")).toBeOnTheScreen()
    await act(async () => undefined)
  })

  it('pays also when the goal’s activity can’t be read first', async () => {
    mockWrite.mockResolvedValue(undefined)
    await open([goal(3, 'Reserve')], expense(), () => { throw new ApiError('network') })
    await screen.findByRole('button', { name: 'Goal, Reserve' })
    await pay('25')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})
