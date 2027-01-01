import { render } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { I18nextProvider } from 'react-i18next'

import { BudgetsScreen } from '@/features/budgets/budgets-screen'
import { ExpenseGroupsScreen } from '@/features/expense-groups/expense-groups-screen'
import { GoalsScreen } from '@/features/goals/goals-screen'
import { LoansScreen } from '@/features/loans/loans-screen'
import { AssetsScreen } from '@/features/manual-assets/assets-screen'
import { assetsFixture } from '@/features/manual-assets/test-fixtures'
import { initMobileI18n } from '@/lib/i18n'

jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' }, isPending: false }) }))

const noop = () => undefined

/** An empty list has one thing to do, and its button takes the whole width on every screen. */
it.each<[string, ReactElement, string[]]>([
  ['Budgets', <BudgetsScreen key="budgets" onBack={noop} onCreateBudget={noop} onOpenBudget={noop} onRefresh={noop} state={{ status: 'loaded', budgets: [] }} />, ['Create your first budget']],
  ['Goals', <GoalsScreen createBlocked={false} key="goals" onCreateGoal={noop} onLogout={noop} onRefresh={noop} onViewDebtStrategy={noop} onViewGoal={noop} restorePending={() => false} state={{ status: 'loaded', data: { goals: [] } }} />, ['Create goal']],
  ['Loans', <LoansScreen key="loans" onBack={noop} onCreateLoan={noop} onOpenLoan={noop} onRefresh={noop} state={{ status: 'loaded', loans: [] }} />, ['Add loan']],
  ['Assets', <AssetsScreen key="assets" onCreateAsset={noop} onCreateWallet={noop} onOpenAsset={noop} onRefresh={noop} state={{ status: 'loaded', data: assetsFixture([], { totalValue: 0 }) }} />, ['Add asset', 'Add crypto wallet']],
  ['Groups', <ExpenseGroupsScreen canWrite key="groups" onCreateGroup={noop} onOpenGroup={noop} onRefresh={noop} state={{ status: 'loaded', groups: [] }} />, ['New group']],
])('%s: the empty list’s actions fill the width', async (_screen, screen, actions) => {
  const view = await render(<I18nextProvider i18n={await initMobileI18n('en')}>{screen}</I18nextProvider>)
  for (const name of actions) expect(view.getByRole('button', { name })).toHaveStyle({ alignSelf: 'stretch' })
})
