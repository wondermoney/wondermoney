import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { householdMembersModel } from '@/features/household/member-attribution'
import { initMobileI18n } from '@/lib/i18n'

import { TransactionsReportPanel } from './transactions-report-panel'

jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: false }) }))

type Props = React.ComponentProps<typeof TransactionsReportPanel>
const props: Props = {
  source: { report: 'spending-vs-normal', asCounted: true, totalAmount: -42.5, completeness: { currencyCode: 'EUR', isComplete: true }, merchants: [{ id: 12, name: 'Corner shop' }] },
  filters: { accountIds: [1], categoryIds: [9, 10, 11], merchantIds: [12], tagIds: [7], memberKeys: [12], memberCurrency: 'USD', statuses: ['BOOKED', 'PENDING'], excludeNonSpending: true },
  accountChoices: [{ id: 1, name: 'Everyday' }, { id: 2, name: 'Savings' }],
  categories: {
    status: 'loaded',
    categories: [{ id: 9, name: 'Food', children: [{ id: 10, name: 'Groceries' }, { id: 11, name: 'Restaurants' }] }],
  } as unknown as Props['categories'],
  members: householdMembersModel({
    members: [{ appuserKey: 11, emailAddress: 'ana@example.test', firstName: 'Ana', role: 'owner' }, { appuserKey: 12, emailAddress: 'bruno@example.test', firstName: 'Bruno', role: 'member' }],
    maxMembers: 6, pendingInvites: [], viewerAppuserKey: 11,
  }),
  tags: { status: 'loaded', tags: [{ tagKey: 7, name: 'Holiday', color: '#ef4444' }] },
  locale: 'en',
  disabled: false,
  onFiltersChange: jest.fn(),
  onShowAll: jest.fn(),
}
const renderPanel = async (overrides: Partial<Props> = {}, language = 'en') => {
  const i18n = await initMobileI18n(language)
  return render(<I18nextProvider i18n={i18n}><TransactionsReportPanel {...props} {...overrides} /></I18nextProvider>)
}

describe('TransactionsReportPanel', () => {
  it('names the report, every filter and what the rows add up to', async () => {
    const view = await renderPanel()
    expect(view.getByText('From the Spending vs normal report')).toBeOnTheScreen()
    expect(view.getByTestId('transactions-report-sum')).toHaveTextContent('-€42.50')
    const lines = { member: 'Member Bruno', accounts: 'Accounts Everyday', categories: 'Categories Food', tags: 'Tags Holiday' }
    // A category chosen with all its subcategories reads as that category.
    for (const [key, text] of Object.entries(lines)) expect(view.getByTestId(`transactions-report-${key}`)).toHaveTextContent(text)
  })

  it('removes on its own each filter the list has no control for', async () => {
    const view = await renderPanel()
    const without = [
      ['Corner shop', { merchantIds: undefined }],
      ['USD', { memberCurrency: undefined }],
      ['Pending transactions included', { statuses: ['BOOKED'] }],
      ['Transfers included', { excludeTransfers: true }],
    ] as const
    expect(view.getAllByRole('button', { name: /^Remove/ })).toHaveLength(without.length)
    for (const [name, change] of without) {
      await fireEvent.press(view.getByRole('button', { name: `Remove ${name} filter` }))
      expect(props.onFiltersChange).toHaveBeenLastCalledWith({ ...props.filters, ...change })
    }
  })

  it('removes one of several merchants once all are named, and all of them until then', async () => {
    const several = { ...props.filters, merchantIds: [12, 13] }
    const view = await renderPanel({ filters: several, source: { ...props.source, merchants: [{ id: 12, name: 'Corner shop' }, { id: 13, name: 'Bakery' }] } })
    await fireEvent.press(view.getByRole('button', { name: 'Remove Bakery filter' }))
    expect(props.onFiltersChange).toHaveBeenLastCalledWith({ ...several, merchantIds: [12] })
    await view.unmount()
    const unnamed = await renderPanel({ filters: several })
    await fireEvent.press(unnamed.getByRole('button', { name: 'Remove 2 selected filter' }))
    expect(props.onFiltersChange).toHaveBeenLastCalledWith({ ...several, merchantIds: undefined })
  })

  it('names the uncategorized rows', async () => {
    const view = await renderPanel({ filters: { uncategorized: true, excludeNonSpending: true, excludeTransfers: true } })
    expect(view.getByTestId('transactions-report-categories')).toHaveTextContent('Categories Uncategorized')
  })

  it('says how many are chosen while a name is missing', async () => {
    const view = await renderPanel({ accountChoices: [] })
    expect(view.getByTestId('transactions-report-accounts')).toHaveTextContent('Accounts 1 selected')
  })

  it('stops saying the report counted the rows once a filter changed, and shows every transaction on request', async () => {
    const view = await renderPanel({ source: { ...props.source, asCounted: false } })
    expect(view.queryByText('The transactions this report counted, with its filters.')).toBeNull()
    // The list still counts as the report does, money out only and no hidden category for one, so it says so.
    expect(view.getByText('Counted the way this report does, with your changes to its filters.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Show all transactions' }))
    expect(props.onShowAll).toHaveBeenCalledTimes(1)
  })

  it('names a row it could not value, and no sum an older server did not send', async () => {
    const view = await renderPanel({ source: { ...props.source, totalAmount: null, completeness: { currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 } } })
    expect(view.getByTestId('transactions-report-sum')).toHaveTextContent('—')
    expect(view.getByTestId('unconverted-amounts-note')).toHaveTextContent(/GBP/)
  })
})
