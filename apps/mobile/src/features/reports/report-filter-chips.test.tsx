import { act, fireEvent, render } from '@testing-library/react-native'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'

import { householdMembersModel } from '@/features/household/member-attribution'
import { initMobileI18n } from '@/lib/i18n'

import { ReportFiltersBar } from './report-filters-bar'
import { useReportFilters } from './use-report-filters'

const members = householdMembersModel({
  members: [
    { appuserKey: 11, emailAddress: 'ana@example.test', firstName: 'Ana', role: 'owner' },
    { appuserKey: 12, emailAddress: 'bruno@example.test', firstName: 'Bruno', role: 'member' },
  ],
  maxMembers: 6, pendingInvites: [], viewerAppuserKey: 11,
})
const mockKeepMerchants = jest.fn()
const options = {
  accounts: [{ id: '1', label: 'Everyday' }],
  categories: [{ id: '9', label: 'Groceries' }, { id: '10', label: 'Rent' }],
  // The chosen merchant is outside the page of results the search returned.
  merchants: [{ id: '4', label: 'Bakery' }],
  merchantSearch: { value: '', onChange: jest.fn(), selectedOptions: [{ id: '5', label: 'Corner shop' }], onSelectionChange: mockKeepMerchants, isLoading: false, isError: false, onRetry: jest.fn() },
  tags: [{ tagKey: 7, name: 'Holiday', color: '#ef4444' }],
  currencies: ['EUR', 'USD'],
  members,
}

let state: ReturnType<typeof useReportFilters>
const keepState = (next: typeof state) => { state = next }
function Bar({ statusToggles, filterOptions }: { statusToggles?: boolean; filterOptions: React.ComponentProps<typeof ReportFiltersBar>['filterOptions'] }) {
  const current = useReportFilters(filterOptions)
  useEffect(() => keepState(current), [current])
  return <ReportFiltersBar filterOptions={filterOptions} filterState={current} onSelectPreset={current.selectPreset} preset={current.preset} statusToggles={statusToggles} />
}
const renderBar = async (props: Partial<React.ComponentProps<typeof Bar>> = {}) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><Bar filterOptions={options} {...props} /></I18nextProvider>)
}

const chooseAll = () => act(async () => {
  state.setMember(12)
  state.setAccountKeys(['1'])
  state.setCategoryKeys(['9', '10'])
  state.setMerchantKeys(['5'])
  state.setTagKeys(['7'])
  state.setCurrencyKey('USD')
  state.setIncludePending(true)
  state.setIncludeTransfers(true)
})

describe('the report filter chips', () => {
  it('name every active filter, and each removes its own alone', async () => {
    const view = await renderBar()
    expect(view.queryByRole('button', { name: /^Remove/ })).toBeNull()
    await chooseAll()

    const removes = [
      ['Bruno', () => state.fields.member === null],
      ['Everyday', () => state.fields.accountKeys.length === 0],
      ['Groceries', () => state.fields.categoryKeys.join() === '10'],
      ['Rent', () => state.fields.categoryKeys.length === 0],
      ['Corner shop', () => state.fields.merchantKeys.length === 0],
      ['Holiday', () => state.fields.tagKeys.length === 0],
      ['USD', () => state.fields.currencyKey === undefined],
      ['Pending transactions included', () => !state.fields.includePending],
      ['Transfers included', () => !state.fields.includeTransfers],
    ] as const
    for (const [index, [name, removed]] of removes.entries()) {
      expect(view.getAllByRole('button', { name: /^Remove/ })).toHaveLength(removes.length - index)
      expect(removed()).toBe(false)
      await fireEvent.press(view.getByRole('button', { name: `Remove ${name} filter` }))
      expect(removed()).toBe(true)
    }
    expect(state.activeFilterCount).toBe(0)
    expect(mockKeepMerchants).toHaveBeenCalledWith([])
  })

  it('leave out the switches of a report they do not change', async () => {
    const view = await renderBar({ statusToggles: false })
    await chooseAll()
    expect(view.queryByText('Pending transactions included')).toBeNull()
    expect(view.queryByText('Transfers included')).toBeNull()
    expect(view.getByText('Holiday')).toBeOnTheScreen()
  })
})

describe('the tag filter', () => {
  it('chooses a tag in the filter sheet', async () => {
    const view = await renderBar()
    await fireEvent.press(view.getByRole('button', { name: 'Filters' }))
    await fireEvent.press(view.getByRole('button', { name: /^Tags, Any/ }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Holiday' }))
    expect(state.filters.tagKeys).toEqual(['7'])
    expect(state.activeFilterCount).toBe(1)
  })

  it.each([undefined, []])('is not offered without tags (%p)', async (tags) => {
    const view = await renderBar({ filterOptions: { ...options, tags } })
    await fireEvent.press(view.getByRole('button', { name: 'Filters' }))
    expect(view.queryByRole('button', { name: /^Tags/ })).toBeNull()
  })
})
