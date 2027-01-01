import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { SMALL_BUTTON_INSET } from '@/components/ui/button'
import { longestWordWidth, textWidth } from '@/components/ui/text-width'
import { BudgetDetailHeader, BudgetLine, MonthNavigator } from '@/features/budgets/budget-parts'
import { BudgetGoalsSection, BudgetsNearLimit } from '@/features/budgets/budget-sections'
import type { BudgetCategoryViewModel, BudgetViewModel } from '@/features/budgets/budgets-view-model'
import type { GoalListItemViewModel } from '@/features/goals/goals-view-model'
import { AssetsScreen } from '@/features/manual-assets/assets-screen'
import { assetFixture, assetsFixture } from '@/features/manual-assets/test-fixtures'
import { TimelineSection } from '@/features/net-worth/home-cashflow'
import { InsightsSection } from '@/features/net-worth/home-sections'
import { NO_ROW_FILTERS, PortfolioActivityToolbar } from '@/features/portfolios/portfolio-activity-toolbar'
import { PortfolioReturnsSection } from '@/features/portfolios/portfolio-sections'
import { recurringItemsResponseSchema } from '@/features/recurring/recurring-contract'
import { groupAgenda } from '@/features/recurring/recurring-calendar'
import { RecurringScreen } from '@/features/recurring/recurring-screen'
import { mapRecurringItems, mapRecurringOccurrences, mapRecurringSummary } from '@/features/recurring/recurring-view-model'
import { recurringItemFixture, recurringSummaryFixture } from '@/features/recurring/test-fixtures'
import { transactionFixture } from '@/features/transactions/test-fixtures'
import { TransactionsScreen } from '@/features/transactions/transactions-screen'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { initMobileI18n } from '@/lib/i18n'
import type { themeTokens } from '@/theme/tokens'

jest.mock('victory-native', () => ({ CartesianChart: () => null, Area: () => null, Line: () => null }))
jest.mock('@/features/transactions/transaction-attachments-section', () => ({ TransactionAttachmentsSection: () => null }))

const mockWindow = { width: 360, height: 800, scale: 3, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }))

type Styled = { props: { style?: unknown }; parent: Styled | null }
const isStyled = (node: Styled, is: (style: Record<string, unknown>) => boolean) => {
  const style = StyleSheet.flatten(node.props.style as never) as Record<string, unknown> | undefined
  return Boolean(style && is(style))
}
/** The nearest ancestor (or the node itself) whose layout satisfies `is`. */
const around = (node: unknown, is: (style: Record<string, unknown>) => boolean) => {
  for (let at = node as Styled | null; at; at = at.parent) if (isStyled(at, is)) return at
  return null
}

/** What lies between a name and the row it shares with its figure, the name included. */
const besideFigure = (name: unknown, figure: unknown) => {
  const shared = new Set<Styled>()
  for (let at = figure as Styled | null; at; at = at.parent) shared.add(at)
  const boxes: Record<string, unknown>[] = []
  for (let at = name as Styled | null; at && !shared.has(at); at = at.parent) boxes.push(StyleSheet.flatten(at.props.style as never) ?? {})
  return boxes
}

const range = { fromDate: '2026-11-01T12:00:00.000Z', toDate: '2026-12-31T12:00:00.000Z' }
const noop = jest.fn()
const recurring = () => (
  <RecurringScreen
    onAgendaMonthChange={noop}
    onBack={noop}
    onRefresh={noop}
    state={{ status: 'loaded', rows: mapRecurringItems(recurringItemsResponseSchema.parse({ items: [recurringItemFixture] })), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false, agenda: groupAgenda(mapRecurringOccurrences({ items: [
      { seriesKey: 1, name: 'Hausratversicherung', date: '2026-12-31T00:00:00.000Z', expectedAmount: 850, status: 'overdue', currency: 'EUR' },
      { seriesKey: 2, name: 'Internet', date: '2026-12-31T00:00:00.000Z', expectedAmount: 39.9, status: 'paid', currency: 'EUR' },
    ] })), agendaMonth: '2026-12' }}
  />
)

const category = { id: 1, name: 'Lebensmittel', icon: 'wallet', bgColor: '#eee', textColor: '#111', planned: 400, budgeted: 400, rawAmount: 400, spent: 386.2, remaining: 13.8, rolledOver: 0, adjustment: 0, overspent: false, progressPercentage: 96.55, recurrence: 'MONTHLY', children: [] } as unknown as BudgetCategoryViewModel
const budget = { id: 1, name: 'Haushalt', currencyCode: 'EUR', year: 2026, month: 12, categories: [category] } as unknown as BudgetViewModel
const goal = { goalId: 1, name: 'Notgroschen', currencyCode: 'EUR', effectiveStatus: 'behind', monthlyShortfall: 500, targetAmount: 6000, availableAmount: 2415.1, meterPercentage: 40 } as unknown as GoalListItemViewModel
/** A budget's month, its name in `period`, beside Month | Year. */
const budgetMonth = () => (
  <BudgetDetailHeader accountCount={0} lead={<MonthNavigator nextDisabled={false} onNext={noop} onPrevious={noop} period="Dezember 2026" previousDisabled={false} />} name="Haushalt" onBack={noop} onChangeView={noop} period="Dezember 2026" view="month" />
)
/** What the arrows and gaps beside the month take. */
const ARROWS = 2 * (36 + 4 + 4)

const transactions = () => <TransactionsScreen categories={{ status: 'loaded', categories: [] }} filters={range} onBack={noop} onBulkReview={noop} onFiltersChange={noop} onMarkReviewed={noop} onRefresh={noop} pending={false} state={{ status: 'loaded', transactions: mapTransactions({ transactions: [transactionFixture] }), refreshing: false }} />

type Case = readonly [page: string, node: () => React.ReactElement, name: string | RegExp, figure: string | RegExp, variant: keyof typeof themeTokens.typography.scale, inset: number]
const cases: readonly Case[] = [
  ['the share of a recurring category', recurring, /^1 Zahlung$/, /der Summe$/, 'label', 0],
  ['the month above the calendar', recurring, 'Dezember 2026', 'Heute', 'metaStrong', 0],
  ['the chosen day of the calendar', recurring, 'Donnerstag, 31. Dezember', '889,90\u00a0€', 'metaStrong', 0],
  ['a payment on the chosen day', recurring, 'Hausratversicherung', '850,00\u00a0€', 'meta', 0],
  ['the date range on Transactions', transactions, '01.11.2026 – 31.12.2026', 'Filter', 'action', SMALL_BUTTON_INSET],
  ['the date range on portfolio activity', () => <PortfolioActivityToolbar aggregate filters={range} onApply={noop} onRowFiltersChange={noop} rowFilters={NO_ROW_FILTERS} rows={[]} />, '01.11.2026 – 31.12.2026', 'Filter', 'action', SMALL_BUTTON_INSET],
  ["a portfolio's return", () => <PortfolioReturnsSection figures={{ assetCount: 1, periodReturn: 5.2 } as never} locale="de" periodLabel="Seit Jahresbeginn" />, 'Rendite Ihrer Investments', /^\+5,20/, 'body', 0],
  ['the kinds on Assets', () => <AssetsScreen onCreateAsset={noop} onOpenAsset={noop} onRefresh={noop} state={{ status: 'loaded', data: assetsFixture([{ ...assetFixture, value: 225_000, valueInUserCurrency: 225_000 }, { ...assetFixture, manualAssetKey: 8, name: 'Auto', kind: 'vehicle', value: 18_000, valueInUserCurrency: 18_000 }]) }} />, 'Immobilie', /^225\.000,00/, 'meta', 0],
  ['the title of a notice on Home', () => <InsightsSection fallbackCurrency="EUR" locale="de" onNavigate={noop} state={{ status: 'loaded', data: { fallback: null, insights: [{ id: 'spending-1', period: '2026-12', severity: 'warning', type: 'spending_vs_normal', facts: { categoryKey: 1, categoryName: 'Entertainment', isSystemCategory: true, currency: 'EUR', baselineAmount: '248.72', currentAmount: '315.39', deviationPercent: '27', direction: 'above' } }] } } as never} />, /üblichen Tempo\.$/, 'Einen Blick wert', 'bodyStrong', 0],
  ['the review line on Home', () => <TimelineSection latest={{ status: 'loaded', data: { review: { count: 1, currency: 'EUR', totalAbs: 42.3 }, transactions: [transactionFixture] } }} locale="de" onNavigate={noop} onRetryLatest={noop} onRetryTimeline={noop} timeline={{ status: 'loaded', data: { currency: null, days: [] } }} upcoming={null} />, /^1 Transaktion zu prüfen/, 'Jetzt prüfen', 'meta', 0],
  ['a category close to its limit on Budgets', () => <BudgetsNearLimit budgets={[budget]} locale="de" monthName="Dezember" onOpenBudget={noop} />, 'Lebensmittel', '13,80\u00a0€', 'bodyStrong', 0],
  ["a category in a budget's month", () => <BudgetLine category={category} currency="EUR" locale="de" view="month" />, 'Lebensmittel', '13,80\u00a0€', 'bodyStrong', 0],
  ['a goal on Budgets', () => <BudgetGoalsSection goals={[goal]} locale="de" onOpenGoal={noop} onOpenGoals={noop} />, 'Notgroschen', 'von 6.000,00\u00a0€', 'bodyStrong', 0],
  ['the month above a budget', budgetMonth, 'Dezember 2026', 'Jahr', 'bodyStrong', ARROWS],
]

beforeAll(() => { jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 31, 12).getTime()) })
afterAll(() => { jest.restoreAllMocks() })

it('keeps the dates of a recurring payment and the dots of the calendar in their place with large text', async () => {
  mockWindow.fontScale = 2.143
  const i18n = await initMobileI18n('de')
  const view = await render(<I18nextProvider i18n={i18n}>{recurring()}</I18nextProvider>)
  expect(around(view.getByText('Zuletzt bezahlt'), (style) => style.flexWrap === 'wrap' && style.maxWidth === '100%')).not.toBeNull()
  const day = StyleSheet.flatten(view.getByTestId('recurring-day-2026-12-31').props.style)
  expect(day).toMatchObject({ minHeight: 44 })
  expect(day.height).toBeUndefined()
})

it('leaves the date range room for a whole date in a language that writes it with spaces', async () => {
  mockWindow.fontScale = 2.143
  const i18n = await initMobileI18n('en')
  const view = await render(<I18nextProvider i18n={i18n}><PortfolioActivityToolbar aggregate filters={range} onApply={noop} onRowFiltersChange={noop} rowFilters={NO_ROW_FILTERS} rows={[]} /></I18nextProvider>)
  const box = around(view.getByText('Nov 1, 2026 – Dec 31, 2026'), (style) => typeof style.width === 'number')!
  expect((StyleSheet.flatten(box.props.style as never) as { width: number }).width).toBeGreaterThanOrEqual(longestWordWidth('Dec\u00a031,\u00a02026', 'action', 2.143) + SMALL_BUTTON_INSET)
})

it('keeps the words of a merchant whole at the normal text size too', async () => {
  mockWindow.fontScale = 1
  const i18n = await initMobileI18n('de')
  const view = await render(<I18nextProvider i18n={i18n}>{transactions()}</I18nextProvider>)
  expect(around(view.getByText('Corner shop'), (style) => typeof style.width === 'number')).not.toBeNull()
})

it.each([
  ['between its dates when a date fits a line', 2.143, 360, 'Nov\u00a01,\u00a02026 – Dec\u00a031,\u00a02026'],
  ["at any space when a date doesn't fit", 3.118, 320, 'Nov 1, 2026 – Dec 31, 2026'],
])('breaks an English date range %s, at %d on %d pt', async (_where, fontScale, width, label) => {
  Object.assign(mockWindow, { fontScale, width })
  const i18n = await initMobileI18n('en')
  const view = await render(<I18nextProvider i18n={i18n}><PortfolioActivityToolbar aggregate filters={range} onApply={noop} onRowFiltersChange={noop} rowFilters={NO_ROW_FILTERS} rows={[]} /></I18nextProvider>)
  mockWindow.width = 360
  expect(view.getByText(/2026 – /).props.children).toBe(label)
})

describe.each(cases)('%s', (_page, node, name, figure, variant, inset) => {
  const draw = async (fontScale: number) => {
    mockWindow.fontScale = fontScale
    const i18n = await initMobileI18n('de')
    const view = await render(<I18nextProvider i18n={i18n}>{node()}</I18nextProvider>)
    // The first of each: a value above a bar is also in the list below it.
    return { name: view.getAllByText(name)[0]!, figure: view.getAllByText(figure)[0]! }
  }

  // iOS: the largest ordinary text size, and `accessibility-large`.
  it.each([1.353, 2.143])('lets the end of the line move under a name without room for its longest word, at %d', async (fontScale) => {
    const line = await draw(fontScale)
    const text = [line.name.props.children].flat().join('')
    const box = around(line.name, (style) => typeof style.width === 'number')
    expect(box).not.toBeNull()
    expect((StyleSheet.flatten(box!.props.style as never) as { width: number }).width).toBeGreaterThanOrEqual((text === 'Dezember 2026' && inset === ARROWS ? textWidth(text, variant, fontScale) : longestWordWidth(text, variant, fontScale)) + inset)
    expect(around(line.figure, (style) => style.marginLeft === 'auto')).not.toBeNull()
    // The name's box and the figure sit in the same row, which wraps.
    expect(around(box!.parent, (style) => style.flexWrap === 'wrap')).toBe(around(line.figure, (style) => style.flexWrap === 'wrap'))
  })

  // React Native keeps the first `flexBasis`, or `flex: 1`, a box had. When the text got smaller, the name
  // kept its old room and pushed the figure off the screen; when it got larger, the name broke inside a word.
  it.each([[2.143, 1], [1, 2.143], [2.143, 1.353]])('is laid out anew when the text size goes from %d to %d with the page open (#2747)', async (from, to) => {
    const i18n = await initMobileI18n('de')
    const page = () => <I18nextProvider i18n={i18n}>{node()}</I18nextProvider>
    mockWindow.fontScale = from
    const view = await render(page())
    const boxes = () => besideFigure(view.getAllByText(name)[0]!, view.getAllByText(figure)[0]!)
    const before = boxes()
    mockWindow.fontScale = to
    await view.rerender(page())
    for (const box of [...before, ...boxes()]) {
      expect(box.flex ?? 0).toBe(0)
      expect(box.flexBasis ?? 'auto').toBe('auto')
    }
    const room = (styles: Record<string, unknown>[]) => styles.find((style) => typeof style.width === 'number')?.width ?? 0
    expect(room(boxes())).not.toBe(room(before))
  })

  it('stays on one line at the normal text size', async () => {
    const line = await draw(1)
    expect(around(line.name, (style) => typeof style.width === 'number' && style.width > 0)).toBeNull()
    expect(around(line.figure, (style) => style.marginLeft === 'auto')).toBeNull()
  })
})
