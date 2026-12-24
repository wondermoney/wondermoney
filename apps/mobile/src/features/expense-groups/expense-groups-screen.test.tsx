import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import type { ExpenseGroupDto } from './expense-groups-contract'
import { ExpenseGroupsScreen } from './expense-groups-screen'
import { groupFixture } from './test-fixtures'

async function renderGroups(...groups: ExpenseGroupDto[]) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><ExpenseGroupsScreen canWrite onCreateGroup={jest.fn()} onOpenGroup={jest.fn()} onRefresh={jest.fn()} state={{ status: 'loaded', groups }} /></I18nextProvider>)
}
const other: ExpenseGroupDto = { ...groupFixture, expenseGroupKey: 5, name: 'Flat', yourBalances: [{ currencyCode: 'EUR', amount: -15 }] }

describe('ExpenseGroupsScreen', () => {
  it('opens on where the reader stands across every group, with both sides when there are two', async () => {
    const view = await renderGroups(groupFixture, other)
    expect(view.getByTestId('your-position')).toHaveTextContent(/25.*You are owed.*You are owed.*40\.00.*You owe.*15\.00/)
    expect(view.getByText('You owe €15.00')).toBeOnTheScreen()
  })

  it('gives each currency its own figure', async () => {
    const view = await renderGroups(groupFixture, { ...other, yourBalances: [{ currencyCode: 'USD', amount: -15 }] })
    expect(view.getByTestId('your-position')).toHaveTextContent(/Your balance.*€40\.00.*\$15\.00/)
  })

  it('shows no figure for groups the reader is not in', async () => {
    const view = await renderGroups({ ...groupFixture, yourBalances: [], members: groupFixture.members.map((member) => ({ ...member, isYou: false })) })
    expect(view.queryByTestId('your-position')).toBeNull()
    expect(view.getByText('You are not in this group')).toBeOnTheScreen()
  })
})
