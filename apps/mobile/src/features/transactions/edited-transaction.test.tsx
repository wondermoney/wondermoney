import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { useState } from 'react'
import { Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { householdMembersModel } from '@/features/household/member-attribution'
import { initMobileI18n } from '@/lib/i18n'

import { transactionFixture } from './test-fixtures'
import type { TransactionDto, TransactionFilters } from './transactions-contract'
import { TransactionsScreen } from './transactions-screen'
import { mapTransactions } from './transactions-view-model'

/** A transaction with text typed in its editor stays on the page, whatever happens to the list under it. */

jest.mock('@/components/ui/date-field', () => jest.requireActual('./test-date-field'))
jest.mock('./transaction-attachments-section', () => ({ TransactionAttachmentsSection: () => null }))

type ScreenProps = React.ComponentProps<typeof TransactionsScreen>
type List = Readonly<{ rows: readonly TransactionDto[]; status?: ScreenProps['state']['status']; total?: number; hasMore?: boolean }>

const trip = { tagKey: 5, name: 'Trip', color: '#ef4444' }
const transaction = (transactionKey: number, name: string, transactionDate: string, more: Partial<TransactionDto> = {}): TransactionDto => ({
  ...transactionFixture, transactionKey, transactionDate, transactionMerchantKey: { name }, ...more,
})
const shop = transaction(41, 'Corner shop', '2026-07-18T10:00:00.000Z', { tags: [trip], attribution: { appuserKey: 11, displayName: 'Ana', overridden: false } })
const cafe = transaction(43, 'Cafe', '2026-07-18T12:00:00.000Z')
const bakery = transaction(42, 'Bakery', '2026-07-18T08:00:00.000Z')
const market = transaction(40, 'Market', '2026-06-30T10:00:00.000Z')
const many = (count: number) => Array.from({ length: count }, (_, index) => transaction(1000 - index, `Shop ${index + 1}`, '2026-07-20T10:00:00.000Z'))

const members = householdMembersModel({
  members: [
    { appuserKey: 11, emailAddress: 'ana@example.test', firstName: 'Ana', role: 'owner' },
    { appuserKey: 12, emailAddress: 'bruno@example.test', firstName: 'Bruno', role: 'member' },
  ],
  maxMembers: 6,
  pendingInvites: [],
  viewerAppuserKey: 11,
})
const categories = { status: 'loaded' as const, categories: [{ id: 8, name: 'Cafes', system: false, color: null, glyph: 'x', countsAsSpending: true, children: [] }] }

/** The list as its page shows it. `show` is an answer from the server: a list read again, for whatever reason. */
async function openList(initial: List, { filters: initialFilters = {}, ...extra }: Partial<ScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  let show!: (list: List) => void
  const save = jest.fn().mockResolvedValue('success')
  const dirty = jest.fn()
  const changedFilters = jest.fn()
  const onKeptRowChange = jest.fn()
  const withoutShop = async () => { show({ rows: initial.rows.filter((row) => row !== shop) }); return 'success' as const }
  const writes = { tags: jest.fn(withoutShop), spentBy: jest.fn(withoutShop), category: jest.fn(withoutShop), review: jest.fn(withoutShop) }
  function Ledger(own: Partial<ScreenProps>) {
    const [filters, setFilters] = useState<TransactionFilters>(initialFilters)
    const [list, setList] = useState(initial)
    show = setList
    const { rows, status = 'loaded' } = list
    const state = (status === 'loaded' || status === 'refresh-error' ? { status, refreshing: false, transactions: mapTransactions({ transactions: [...rows] }) } : { status }) as ScreenProps['state']
    return (
      <TransactionsScreen
        categories={categories}
        filters={filters}
        hasAnyTransactions
        hasMore={list.hasMore ?? false}
        members={members}
        onAssignCategory={writes.category}
        onBack={jest.fn()}
        onBulkReview={writes.review}
        onCreateTag={jest.fn()}
        onDeleteOne={jest.fn(async () => { show({ rows: initial.rows.filter((row) => row !== shop) }); return 'success' as const })}
        onEditAmount={save}
        onEditDirtyChange={dirty}
        onFiltersChange={(next) => { changedFilters(next); setFilters(next) }}
        onKeptRowChange={onKeptRowChange}
        onMarkReviewed={writes.review}
        onRefresh={jest.fn()}
        onSetSpentBy={writes.spentBy}
        onSetTags={writes.tags}
        state={state}
        tags={{ status: 'loaded', tags: [trip] }}
        total={list.total ?? rows.length}
        {...extra}
        {...own}
      />
    )
  }
  const tree = (own: Partial<ScreenProps> = {}) => <I18nextProvider i18n={i18n}><Ledger {...own} /></I18nextProvider>
  const view = await render(tree())
  return {
    view, save, dirty, changedFilters, onKeptRowChange, writes,
    show: (list: List) => act(async () => show(list)),
    withProps: (own: Partial<ScreenProps>) => view.rerender(tree(own)),
  }
}
type View = Awaited<ReturnType<typeof openList>>['view']

const press = (view: View, role: 'button' | 'menuitem' | 'checkbox' | 'radio', name: string | RegExp) => fireEvent.press(view.getByRole(role, { name }))
const fromMenu = async (view: View, name: string, action: string) => { await press(view, 'button', `Actions for ${name}`); await press(view, 'menuitem', action) }
const startEdit = (view: View, name = 'Corner shop') => fromMenu(view, name, 'Edit amount')
const typeDescription = (view: View, text: string) => fireEvent.changeText(view.getByLabelText('Transaction description'), text)
const draft = (view: View) => view.queryByLabelText('Transaction description', { includeHiddenElements: true })?.props.value as string | undefined
const rowNames = (view: View) => view.getAllByRole('button', { name: /^[^,]+, .*Daily account/ }).map((row) => String(row.props.accessibilityLabel).split(',')[0])
const answer = (style: 'cancel' | 'destructive') => jest.spyOn(Alert, 'alert').mockReset()
  .mockImplementation((_title, _message, buttons) => buttons?.find((button) => button.style === style)?.onPress?.())

const openEdited = async (initial: List = { rows: [cafe, shop, bakery] }, extra: Partial<ScreenProps> = {}) => {
  const list = await openList(initial, extra)
  await startEdit(list.view)
  await typeDescription(list.view, 'Team lunch')
  return list
}
/** What was typed is there, in one row, can be saved, and the row goes once it is. */
const expectKeptThenSaved = async ({ view, save, dirty }: Awaited<ReturnType<typeof openList>>) => {
  expect(draft(view)).toBe('Team lunch')
  expect(dirty).toHaveBeenLastCalledWith(true)
  expect(rowNames(view).filter((name) => name === 'Corner shop')).toHaveLength(1)
  await press(view, 'button', 'Save changes')
  expect(save).toHaveBeenCalledWith(41, undefined, 'Team lunch')
  await waitFor(() => expect(draft(view)).toBeUndefined())
  expect(rowNames(view)).not.toContain('Corner shop')
  expect(dirty).toHaveBeenLastCalledWith(false)
}

let alert: jest.SpyInstance
beforeEach(() => { alert = answer('cancel') })
afterEach(() => jest.restoreAllMocks())

describe('a transaction with unsaved changes', () => {
  const selectShop = async (view: View) => fromMenu(view, 'Corner shop', 'Select')
  type Opened = Awaited<ReturnType<typeof openList>>
  const ways: readonly [string, TransactionFilters, (list: Opened) => Promise<unknown>][] = [
    ['its tag is taken off in a list of that tag', { tagIds: [5] }, async ({ view, writes }) => {
      await fromMenu(view, 'Corner shop', 'Edit tags')
      await press(view, 'checkbox', 'Trip')
      await press(view, 'button', 'Save tags')
      expect(writes.tags).toHaveBeenCalledWith(41, [])
    }],
    ['it goes to another member in a list of one', { memberKeys: [11] }, async ({ view, writes }) => {
      await fromMenu(view, 'Corner shop', 'Change spent by')
      await press(view, 'radio', 'Bruno')
      expect(writes.spentBy).toHaveBeenCalledWith(41, 12)
    }],
    ['its category changes in a list of one category', { categoryIds: [3] }, async ({ view, writes }) => {
      await selectShop(view)
      await press(view, 'button', 'Choose category')
      await press(view, 'menuitem', /Cafes/)
      expect(writes.category).toHaveBeenCalledWith([41], 8)
    }],
    ['it is reviewed with others in the list of those to review', { needsReview: true }, async ({ view, writes }) => {
      await selectShop(view)
      await press(view, 'checkbox', 'Select Bakery')
      await press(view, 'button', 'Review selected')
      expect(writes.review).toHaveBeenCalledWith([41, 42])
    }],
    ['it is reviewed on its own in the list of those to review', { needsReview: true }, async ({ view, writes }) => {
      await fromMenu(view, 'Corner shop', 'Mark as reviewed')
      expect(writes.review).toHaveBeenCalledWith(41)
    }],
    ['a list read again no longer has it', {}, ({ show }) => show({ rows: [cafe, bakery] })],
    ['a bank sync moves it past the rows that are read', {}, ({ show }) => show({ rows: many(49), total: 52, hasMore: true })],
  ]
  it.each(ways)('stays when %s', async (_way, filters, happen) => {
    const list = await openEdited(undefined, { filters })
    await happen(list)
    expect(draft(list.view)).toBe('Team lunch')
    expect(list.view.getByText('This transaction is no longer in this list. It stays here until you save or discard your changes.')).toBeOnTheScreen()
    expect(alert).not.toHaveBeenCalled()
    await expectKeptThenSaved(list)
  })

  it('goes when its changes are discarded', async () => {
    const { view, show, dirty } = await openEdited()
    await show({ rows: [cafe, bakery] })
    await press(view, 'button', 'Cancel')
    expect(alert).toHaveBeenCalledTimes(1)
    expect(draft(view)).toBe('Team lunch')
    answer('destructive')
    await press(view, 'button', 'Cancel')
    await waitFor(() => expect(rowNames(view)).toEqual(['Cafe', 'Bakery']))
    expect(dirty).toHaveBeenLastCalledWith(false)
  })

  it('stays through a merchant search without a question, and while the search is read or fails', async () => {
    const list = await openEdited()
    const { view, show, changedFilters } = list
    await press(view, 'button', 'Filters')
    await fireEvent.changeText(view.getByLabelText('Merchant'), 'bakery')
    await waitFor(() => expect(changedFilters).toHaveBeenCalledWith({ merchantSearch: 'bakery' }))
    for (const status of ['loading', 'error'] as const) {
      await show({ rows: [], status })
      expect(draft(view)).toBe('Team lunch')
      // Whether the new list has it is not known yet.
      expect(view.queryByText(/no longer in this list/)).toBeNull()
      expect(view.queryByText(/^0 transactions/)).toBeNull()
    }
    expect(view.getByRole('button', { name: 'Retry', includeHiddenElements: true })).toBeTruthy()
    await show({ rows: [bakery] })
    expect(alert).not.toHaveBeenCalled()
    await fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0])
    await expectKeptThenSaved(list)
  })

  it('stays through another date range and other filters without a question', async () => {
    const list = await openEdited()
    const { view, show, withProps } = list
    await press(view, 'button', /^Date range,/)
    await press(view, 'radio', 'Last 30 days')
    await show({ rows: [] })
    expect(draft(view)).toBe('Team lunch')
    // A tag deleted somewhere else leaves the filters by itself.
    await withProps({ filters: { tagIds: [] } })
    expect(alert).not.toHaveBeenCalled()
    await expectKeptOnly(list)
  })
  const expectKeptOnly = async (list: Opened) => {
    expect(rowNames(list.view)).toEqual(['Corner shop'])
    expect(list.view.getByText('No matching transactions')).toBeOnTheScreen()
    expect(draft(list.view)).toBe('Team lunch')
  }

  it('still asks before another transaction is edited', async () => {
    const { view, show } = await openEdited()
    await show({ rows: [cafe, bakery] })
    await startEdit(view, 'Bakery')
    expect(alert).toHaveBeenCalledTimes(1)
    expect(draft(view)).toBe('Team lunch')
  })

  it('is not left behind "Show more" when newer transactions come before it', async () => {
    const pushedBack = { rows: [...many(60), shop, bakery] }
    const untouched = await openList({ rows: [shop, bakery] })
    await untouched.show(pushedBack)
    expect(untouched.view.getByRole('button', { name: /^Show 12 more/ })).toBeOnTheScreen()
    await untouched.view.unmount()

    const { view, show, dirty } = await openEdited({ rows: [shop, bakery] })
    await show(pushedBack)
    expect(view.getByRole('button', { name: /^Show 1 more/ })).toBeOnTheScreen()
    expect(dirty).toHaveBeenLastCalledWith(true)
  })

  it('is one row again when the next page brings it back', async () => {
    const { view, show } = await openEdited()
    await show({ rows: [cafe], hasMore: true, total: 3 })
    expect(rowNames(view)).toEqual(['Cafe', 'Corner shop'])
    await show({ rows: [cafe, shop, bakery] })
    expect(rowNames(view)).toEqual(['Cafe', 'Corner shop', 'Bakery'])
    expect(view.queryByText(/no longer in this list/)).toBeNull()
    expect(draft(view)).toBe('Team lunch')
  })

  it('stands on its own day, which is headed once, and is left out of the count', async () => {
    const { view, show } = await openEdited({ rows: [cafe, shop, bakery, market] })
    const headings = () => [view.getAllByText(/^(July|June) 2026$/).length, view.getAllByTestId('transaction-day', { includeHiddenElements: true }).length]
    expect(headings()).toEqual([2, 2])
    await show({ rows: [cafe, bakery, market] })
    expect(rowNames(view)).toEqual(['Cafe', 'Corner shop', 'Bakery', 'Market'])
    expect(headings()).toEqual([2, 2])
    expect(view.getByText('3 transactions')).toBeOnTheScreen()
    await show({ rows: [market] })
    expect(rowNames(view)).toEqual(['Corner shop', 'Market'])
    expect(headings()).toEqual([2, 2])
    expect(view.getByText('1 transaction')).toBeOnTheScreen()
  })

  it('is not selected with the rows of the list', async () => {
    const { view, show, writes } = await openEdited()
    await fromMenu(view, 'Corner shop', 'Select')
    await show({ rows: [cafe, bakery] })
    expect(view.getByText('0 transactions selected')).toBeOnTheScreen()
    expect(view.queryByRole('checkbox', { name: 'Select Corner shop' })).toBeNull()
    await press(view, 'button', 'Select all 2 loaded transactions')
    expect(view.getByText('2 transactions selected')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /matching/ })).toBeNull()
    await press(view, 'button', 'Review selected')
    expect(writes.review).toHaveBeenCalledWith([42, 43])
  })

  it('offers only its editor, as the rest of it may have changed', async () => {
    const { view, show } = await openEdited()
    await show({ rows: [cafe, bakery] })
    expect(view.queryByRole('button', { name: 'Actions for Corner shop' })).toBeNull()
    expect(view.getAllByText('Needs review')).toHaveLength(2)
    expect(view.queryAllByText('Trip')).toHaveLength(0)
  })

  it('can be read but not saved once it is deleted', async () => {
    const { view, show, onKeptRowChange, withProps, save } = await openEdited()
    expect(onKeptRowChange).not.toHaveBeenCalledWith(41)
    await show({ rows: [cafe, bakery] })
    expect(onKeptRowChange).toHaveBeenLastCalledWith(41)
    await withProps({ keptRowGone: true })
    expect(view.getByText('This transaction was deleted or is no longer available. You can still copy what you typed, but it can’t be saved.')).toBeOnTheScreen()
    expect(view.queryByText(/no longer in this list/)).toBeNull()
    expect(draft(view)).toBe('Team lunch')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    answer('destructive')
    await press(view, 'button', 'Cancel')
    await waitFor(() => expect(rowNames(view)).toEqual(['Cafe', 'Bakery']))
    expect(onKeptRowChange).toHaveBeenLastCalledWith(null)
    expect(save).not.toHaveBeenCalled()
  })

  it('goes with its changes when the person deletes it', async () => {
    const { view, dirty } = await openEdited()
    await fromMenu(view, 'Corner shop', 'Delete')
    await press(view, 'button', 'Delete 1 transaction')
    await waitFor(() => expect(rowNames(view)).toEqual(['Cafe', 'Bakery']))
    expect(dirty).toHaveBeenLastCalledWith(false)
  })

  it('can still be read when its account becomes one the person only views', async () => {
    const { view, withProps } = await openEdited()
    await withProps({ readOnlyAccountIds: new Set([7]) })
    expect(draft(view)).toBe('Team lunch')
  })
})

describe('a transaction being edited with nothing changed', () => {
  it('leaves with the list, and its editor closes when other rows are searched', async () => {
    const { view, show, dirty, changedFilters, onKeptRowChange } = await openList({ rows: [cafe, shop, bakery] })
    await startEdit(view)
    await show({ rows: [cafe, bakery] })
    expect(rowNames(view)).toEqual(['Cafe', 'Bakery'])
    expect(dirty).not.toHaveBeenCalledWith(true)
    expect(onKeptRowChange).not.toHaveBeenCalledWith(41)

    await show({ rows: [cafe, shop, bakery] })
    expect(draft(view)).toBe('Card purchase')
    await press(view, 'button', 'Filters')
    await fireEvent.changeText(view.getByLabelText('Merchant'), 'shop')
    await waitFor(() => expect(changedFilters).toHaveBeenCalledWith({ merchantSearch: 'shop' }))
    expect(draft(view)).toBeUndefined()
  })
})
