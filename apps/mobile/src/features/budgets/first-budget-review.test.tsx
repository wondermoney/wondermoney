import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import type { BudgetRecurrence } from './budgets-contract'
import { mapBudget } from './budgets-view-model'
import { FirstBudgetReview } from './first-budget-review'
import type { CategoryReview } from './use-budget-category-mutation'
import { budgetFixture, childRow, fixtureT, parentRow } from './test-fixtures'

const mockCapture = jest.fn()
let mockReadOnly = false
let mockHidden = false
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden, toggle: jest.fn() }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockReadOnly ? 'refused' : 'allowed', demo: false, refetch: jest.fn() }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => false }))

const offer = (categoryKey: number, suggested: number | null, hasEnoughData = true) => ({
  categoryKey,
  categoryName: 'Unused',
  suggested,
  hasEnoughData,
  median: 100,
  average: 100,
  monthsWithData: 3,
})
const suggestions = [offer(11, 105), offer(12, 100), offer(13, 30, false), offer(14, null), offer(15, 50), offer(99, 500)]
const row = (category_key: number, child_category_name: string, category_recurrency: BudgetRecurrence | null = 'MONTHLY') => ({
  ...childRow,
  category_key,
  child_category_name,
  category_recurrency,
  category_budgeted_amount: 60,
})
async function setup(currencyCode = 'EUR', language = 'en', categories = suggestions) {
  const i18n = await initMobileI18n(language)
  const budget = mapBudget(
    {
      ...budgetFixture,
      currencyCode,
      categories: [
        parentRow,
        row(11, 'Insurance', 'ANNUALLY'),
        row(12, 'Rent', 'MONTHLY_14'),
        row(13, 'Power'),
        row(14, 'Gas'),
        row(15, 'Legacy', null),
      ],
    },
    fixtureT,
  )
  const onSave = jest.fn().mockResolvedValue(undefined)
  const onRefresh = jest.fn().mockResolvedValue(budget)
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <FirstBudgetReview
        budget={budget}
        suggestions={new Map(categories.map((item) => [item.categoryKey, item]))}
        onSave={async ({ changes, onSaved }: CategoryReview) => {
          for (const { categoryId, value } of changes) {
            await onSave(categoryId, value)
            onSaved(categoryId)
          }
        }}
        onRefresh={onRefresh}
      />
    </I18nextProvider>,
  )
  const open = () => fireEvent.press(view.getByRole('button', { name: i18n.t('budgetSuggestions.title') }))
  const save = () => fireEvent.press(view.getByRole('button', { name: i18n.t('common.save') }))
  return { view, open, save, onSave, onRefresh, i18n, budget }
}

beforeEach(() => {
  mockCapture.mockReset()
  mockReadOnly = false
  mockHidden = false
})

it('offers only eligible leaves, and asks before it discards edits', async () => {
  const { view, open, onSave, i18n } = await setup()
  await open()
  expect(view.getAllByRole('checkbox')).toHaveLength(2)
  expect(view.getByRole('button', { name: 'Save' })).toBeDisabled()
  await fireEvent.press(view.getByRole('checkbox', { name: /Insurance/ }))
  expect(view.getByDisplayValue('1260')).toBeOnTheScreen()
  expect(view.getByText('€300.00')).toBeOnTheScreen()
  await fireEvent.changeText(view.getByDisplayValue('1260'), '0')
  expect(view.getByRole('button', { name: 'Save' })).toBeDisabled()
  const cancel = () => fireEvent.press(view.getAllByRole('button', { name: i18n.t('common.cancel') })[0])
  const isOpen = () => view.queryAllByRole('checkbox').length > 0
  await expectAskedBeforeClosing(cancel, isOpen)
  await open()
  await fireEvent.press(view.getByRole('checkbox', { name: /Insurance/ }))
  await fireEvent.press(view.getByRole('checkbox', { name: /Insurance/ }))
  await expectClosedAtOnce(cancel, isOpen)
  await open()
  expect(view.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
  expect(onSave).not.toHaveBeenCalled()
  expect(mockCapture).not.toHaveBeenCalled()
})

it.each([
  ['JPY', 86],
  ['KWD', 85.714],
  ['EUR', 85.71],
] as const)('saves only the selected amount at %s precision', async (currency, amount) => {
  const { view, open, save, onSave } = await setup(currency)
  await open()
  await fireEvent.press(view.getByRole('checkbox', { name: /Rent/ }))
  await save()
  expect(onSave.mock.calls).toEqual([[12, { amount, recurrency: 'MONTHLY_14', applyToFollowingMonths: false }]])
  expect(mockCapture.mock.calls).toEqual([['budget_suggestions_completed']])
})

it('keeps edits after partial failure, then retries only the unfinished category', async () => {
  const { view, open, save, onSave, onRefresh, i18n } = await setup('EUR', 'pt-PT')
  onSave.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('network'))
  await open()
  await fireEvent.press(view.getByRole('button', { name: i18n.t('budgetSuggestions.all') }))
  await fireEvent.changeText(view.getByDisplayValue('85,71'), '99,5')
  await save()
  expect(await view.findByRole('alert')).toBeOnTheScreen()
  expect(mockCapture).not.toHaveBeenCalled()
  await fireEvent.press(view.getByRole('button', { name: i18n.t('common.retry') }))
  await waitFor(() => expect(mockCapture).toHaveBeenCalledTimes(1))
  expect(onRefresh).toHaveBeenCalled()
  expect(onSave.mock.calls.map(([id, value]) => [id, value.amount])).toEqual([
    [11, 1260],
    [12, 99.5],
    [12, 99.5],
  ])
})

it.each([true, false])(
  'keeps manual setup available without a review for viewers or missing history (viewer = %s)',
  async (readOnly) => {
    mockReadOnly = readOnly
    const { view } = await setup('EUR', 'en', readOnly ? suggestions : [offer(11, null)])
    expect(view.queryByRole('button')).toBeNull()
  },
)

it('keeps suggested amounts out of inputs and accessible labels while amounts are hidden', async () => {
  mockHidden = true
  const { view, open } = await setup()
  await open()
  await fireEvent.press(view.getByRole('button', { name: 'Select all' }))
  expect(view.queryByDisplayValue('1260')).toBeNull()
  expect(view.queryByRole('checkbox', { name: /1,260/ })).toBeNull()
  expect(view.getByRole('button', { name: 'Show amounts' })).toBeOnTheScreen()
})

it('does not replace a category changed by another member while the review was open', async () => {
  const { view, open, save, onSave, onRefresh, budget } = await setup()
  await open()
  await fireEvent.press(view.getByRole('checkbox', { name: /Rent/ }))
  onRefresh.mockResolvedValueOnce({
    ...budget,
    categories: [{ children: [{ ...budget.categories[0].children[1], rawAmount: 125 }] }],
  })
  await save()
  expect(await view.findByRole('alert')).toHaveTextContent(/budget changed/i)
  expect(onSave).not.toHaveBeenCalled()
  expect(mockCapture).not.toHaveBeenCalled()
})

it('recognizes a saved amount after a lost response without writing it twice', async () => {
  const { view, open, save, onSave, onRefresh, budget } = await setup()
  await open()
  await fireEvent.press(view.getByRole('checkbox', { name: /Insurance/ }))
  onSave.mockRejectedValueOnce(new ApiError('network'))
  await save()
  onRefresh.mockResolvedValueOnce({
    ...budget,
    categories: [{ children: [{ ...budget.categories[0].children[0], rawAmount: 1260 }] }],
  })
  await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
  expect(onSave).toHaveBeenCalledTimes(1)
  expect(mockCapture.mock.calls).toEqual([['budget_suggestions_completed']])
})

it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('renders the review controls and local decimal input in %s', async (language) => {
  const { view, open, i18n } = await setup('EUR', language)
  await open()
  await fireEvent.press(view.getByRole('button', { name: i18n.t('budgetSuggestions.all') }))
  expect(view.getByDisplayValue(new Intl.NumberFormat(language).format(85.71))).toBeOnTheScreen()
  expect(view.getByRole('button', { name: i18n.t('common.save') })).toBeEnabled()
})
