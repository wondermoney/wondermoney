/**
 * The example amounts on the empty pages are in the person's own currency, with its decimals and
 * at a size that makes sense in it: no euros for someone who keeps yen, and no rent of 1,200 yen.
 */
import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { BudgetsScreen } from '@/features/budgets/budgets-screen'
import { GoalsScreen } from '@/features/goals/goals-screen'
import { LoansScreen } from '@/features/loans/loans-screen'
import { NO_HOUSEHOLD_MEMBERS } from '@/features/household/member-attribution'
import { initMobileI18n } from '@/lib/i18n'

import { AccountsScreen } from './accounts-screen'

let mockAccounts: { data?: { accounts: never[]; currencyCode?: string }; isPending: boolean }
jest.mock('./use-accounts', () => ({ useAccounts: () => mockAccounts }))

const noop = jest.fn()
const budgets = <BudgetsScreen state={{ status: 'loaded', budgets: [] }} onBack={noop} onCreateBudget={noop} onOpenBudget={noop} onRefresh={noop} />
const goals = <GoalsScreen state={{ status: 'loaded', data: { goals: [] } }} createBlocked={false} onCreateGoal={noop} onLogout={noop} onRefresh={noop} onRestoreGoal={noop} onViewDebtStrategy={noop} onViewGoal={noop} restorePending={() => false} />

type Rendered = string | null | Rendered[] | { children: Rendered[] | null }
/** The text on the page, without the props `renderedText` reads too: colours and sizes hold digits. */
const written = (node: Rendered): string => (
  node === null ? '' : typeof node === 'string' ? node : Array.isArray(node) ? node.map(written).join('') : written(node.children)
)

async function textOf(node: React.ReactElement, locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const view = await render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  const text = written(view.toJSON() as Rendered)
  await view.unmount()
  return text.replaceAll('\u00A0', ' ')
}

const keeps = (currencyCode?: string) => { mockAccounts = { data: { accounts: [], currencyCode }, isPending: false } }

describe('the example amounts of an empty page', () => {
  it.each([
    ['EUR', ['€1,200.00', '€1,500.00', '€1,605.00'], ['€2,400.00', '€6,000.00', '€850.00']],
    ['JPY', ['¥120,000', '¥150,000', '¥160,500'], ['¥240,000', '¥600,000', '¥85,000']],
    ['KWD', ['KWD 1,200.000', 'KWD 1,500.000', 'KWD 1,605.000'], ['KWD 2,400.000', 'KWD 6,000.000', 'KWD 850.000']],
  ])('are in %s for someone who keeps it', async (currency, inBudgets, inGoals) => {
    keeps(currency)
    const budgetsText = await textOf(budgets)
    for (const amount of inBudgets) expect(budgetsText).toContain(amount)
    const goalsText = await textOf(goals)
    for (const amount of inGoals) expect(goalsText).toContain(amount)
    if (currency !== 'EUR') expect(budgetsText + goalsText).not.toMatch(/€/)
  })

  it('are written as the language writes them', async () => {
    keeps('JPY')
    expect(await textOf(goals, 'pt-PT')).toContain('240 000 JP¥')
  })

  it('are blank until the currency is known, and euros when the server names none', async () => {
    mockAccounts = { isPending: true }
    expect(await textOf(budgets)).not.toMatch(/\d/)
    expect(await textOf(goals)).not.toMatch(/€|\d,?\d{3}/)
    // A request that failed says nothing about the currency either.
    mockAccounts = { isPending: false }
    expect(await textOf(budgets)).not.toMatch(/\d/)
    keeps(undefined)
    expect(await textOf(budgets)).toContain('€1,200.00')
  })

  it('are in the currency of the accounts answer on the empty accounts page', async () => {
    const page = (currencyCode: string) => <AccountsScreen state={{ status: 'loaded', data: { accounts: [], currencyCode } }} members={NO_HOUSEHOLD_MEMBERS} onCreateAccount={noop} onLogout={noop} onRefresh={noop} onSelectAccount={noop} onViewTransactions={noop} />
    const yen = await textOf(page('JPY'))
    expect(yen).toMatch(/1,043,000/)
    expect(yen).toMatch(/-¥?100,050/)
    expect(yen).not.toMatch(/€/)
    expect(await textOf(page('KWD'))).toMatch(/10,430\.000/)
  })

  it('name no currency on the empty loans page before its overview arrives', async () => {
    const page = (currency?: string) => <LoansScreen state={{ status: 'loaded', loans: [] }} onCreateLoan={noop} onOpenLoan={noop} onRefresh={noop} overview={currency ? { currency, interestFeesThisMonth: 0, monthlyRepaymentTotal: 0, netWorthImpact: 0, repaymentsNeedingReviewCount: 0, totalOutstandingDebt: 0 } : null} />
    expect(await textOf(page())).not.toMatch(/€/)
    expect(await textOf(page('JPY'))).toContain('¥0')
  })
})
