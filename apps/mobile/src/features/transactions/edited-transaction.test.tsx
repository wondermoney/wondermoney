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

  it('closes with the household it belongs to', async () => {
    const { view, show, dirty, withProps } = await openEdited()
    await show({ rows: [cafe, bakery] })
    await withProps({ household: 1 })
    expect(rowNames(view)).toEqual(['Cafe', 'Bakery'])
    expect(draft(view)).toBeUndefined()
    expect(dirty).toHaveBeenLastCalledWith(false)
    expect(alert).not.toHaveBeenCalled()
  })

  it('can still be read on the page of an account nobody can open any more, and is asked about there', async () => {
    const { view, show, onKeptRowChange, withProps, dirty } = await openEdited(undefined, { perAccount: true })
    await show({ rows: [], status: 'not-found' })
    expect(draft(view)).toBe('Team lunch')
    expect(view.getByText('Account not found')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(onKeptRowChange).toHaveBeenLastCalledWith(41)
    await withProps({ keptRowGone: true })
    expect(view.getByText(/^This transaction was deleted or is no longer available/)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(dirty).toHaveBeenLastCalledWith(true)
    answer('destructive')
    await press(view, 'button', 'Cancel')
    expect(draft(view)).toBeUndefined()
    expect(view.getByText('Account not found')).toBeOnTheScreen()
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

describe('what an edit sends', () => {
  const typeAmount = (view: View, text: string) => fireEvent.changeText(view.getByTestId('transaction-edit-amount'), text)
  const typeDate = (view: View, day: string) => fireEvent.changeText(view.getByLabelText('Date'), day)
  const saveChanges = (view: View) => press(view, 'button', 'Save changes')
  const manual: Partial<TransactionDto> = { dateEditable: true, settlementAmount: -12.5 }
  const openManual = async (more: Partial<TransactionDto> = {}) => {
    const own = { ...shop, ...manual, ...more }
    const list = await openList({ rows: [cafe, own, bakery] })
    await fromMenu(list.view, 'Corner shop', more.dateEditable === false ? 'Edit amount' : 'Edit transaction')
    return { ...list, change: (changed: Partial<TransactionDto>) => list.show({ rows: [cafe, { ...own, ...changed }, bakery] }) }
  }

  const fields = {
    amount: { value: (view: View) => view.getByTestId('transaction-edit-amount').props.value as string, type: (view: View) => typeAmount(view, '9'), sent: ['-9', undefined], theirs: { editedSettlementAmount: -7.5 }, shown: '7.5' },
    description: { value: draft, type: (view: View) => typeDescription(view, 'Team lunch'), sent: [undefined, 'Team lunch'], theirs: { description: 'Dinner with Bruno' }, shown: 'Dinner with Bruno' },
    date: { value: (view: View) => view.getByLabelText('Date').props.value as string, type: (view: View) => typeDate(view, '2026-07-15'), sent: [undefined, undefined, '2026-07-15'], theirs: { transactionDate: '2026-07-16T10:00:00.000Z' }, shown: '2026-07-16' },
  }
  type FieldName = keyof typeof fields
  it.each<[FieldName, FieldName]>([
    ['amount', 'description'], ['amount', 'date'], ['description', 'amount'], ['description', 'date'], ['date', 'amount'], ['date', 'description'],
  ])('sends the %s alone when the %s was changed somewhere else meanwhile, and shows that change', async (typed, other) => {
    const { view, save, dirty, change } = await openManual()
    await fields[typed].type(view)
    const own = fields[typed].value(view)
    await change(fields[other].theirs)
    expect(fields[other].value(view)).toBe(fields[other].shown)
    expect(fields[typed].value(view)).toBe(own)
    await saveChanges(view)
    expect(save.mock.calls).toEqual([[41, ...fields[typed].sent]])
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false))
  })

  describe('a field that passes through the value it opened with, once the server changed that field', () => {
    /** Types each text in turn, the list coming back again after each, as it does whenever the page is drawn. */
    const typeOn = async ({ view, change }: Awaited<ReturnType<typeof openManual>>, name: FieldName, type: (view: View, text: string) => unknown, texts: readonly string[]) => {
      for (const [index, text] of texts.entries()) {
        await type(view, text)
        await change(fields[name].theirs)
        await change({ ...fields[name].theirs })
        expect([index, fields[name].value(view)]).toEqual([index, text])
      }
    }
    it.each<[FieldName, string, (view: View, text: string) => unknown, readonly string[], readonly unknown[]]>([
      ['amount', 'while more is typed', typeAmount, ['12.', '12.5', '12.55'], ['-12.55', undefined]],
      ['amount', 'and stays there', typeAmount, ['10', '12.5'], ['-12.5', undefined]],
      ['description', 'while more is typed', typeDescription, ['Card purchas', 'Card purchase', 'Card purchases'], [undefined, 'Card purchases']],
      ['description', 'and stays there', typeDescription, ['Team lunch', 'Card purchase'], [undefined, 'Card purchase']],
      ['date', 'and stays there', typeDate, ['2026-07-15', '2026-07-18'], [undefined, undefined, '2026-07-18']],
    ])('keeps the %s %s, and sends it', async (name, _how, type, texts, sent) => {
      const list = await openManual()
      await typeOn(list, name, type, texts)
      expect(list.dirty).toHaveBeenLastCalledWith(true)
      await saveChanges(list.view)
      expect(list.save.mock.calls).toEqual([[41, ...sent]])
    })

    it('leaves out a date put back after the bank took over the date', async () => {
      const list = await openManual()
      await typeAmount(list.view, '9')
      await typeDate(list.view, '2026-07-15')
      await list.change({ dateEditable: false })
      await typeDate(list.view, '2026-07-18')
      await saveChanges(list.view)
      expect(list.save.mock.calls).toEqual([[41, '-9', undefined]])
    })
  })

  it.each<[FieldName, (view: View) => Parameters<typeof fireEvent>[0], (view: View, text: string) => unknown]>([
    ['amount', (view) => view.getByTestId('transaction-edit-amount'), typeAmount],
    ['description', (view) => view.getByLabelText('Transaction description'), typeDescription],
  ])('leaves the text of the %s alone until the field is left', async (name, field, type) => {
    const { view, save, change } = await openManual()
    const opened = fields[name].value(view)
    await fireEvent(field(view), 'focus')
    await type(view, `${opened}1`)
    await type(view, String(opened))
    await change(fields[name].theirs)
    expect(fields[name].value(view)).toBe(opened)
    await fireEvent(field(view), 'blur')
    expect(fields[name].value(view)).not.toBe(opened)
    await saveChanges(view)
    expect(save).not.toHaveBeenCalled()
  })

  it.each<[FieldName, (view: View) => Parameters<typeof fireEvent>[0], (view: View, text: string) => unknown, string, unknown[]]>([
    ['amount', (view) => view.getByTestId('transaction-edit-amount'), typeAmount, '10', [41, '-12.5', undefined]],
    ['description', (view) => view.getByLabelText('Transaction description'), typeDescription, 'Team lunch', [41, undefined, 'Card purchase']],
  ])('sends the %s put back over what someone else made of it, with the keyboard still open', async (name, field, type, typed, sent) => {
    for (const leave of [false, true]) {
      const { view, save, change } = await openManual()
      const opened = String(fields[name].value(view))
      await fireEvent(field(view), 'focus')
      await type(view, typed)
      await change(fields[name].theirs)
      await type(view, opened)
      if (leave) await fireEvent(field(view), 'blur')
      expect(fields[name].value(view)).toBe(opened)
      await saveChanges(view)
      expect(save.mock.calls).toEqual([sent])
      await view.unmount()
    }
  })

  it('has nothing to discard when what was typed was put back and the transaction is the same', async () => {
    const { view, save, dirty, change } = await openManual()
    for (const text of ['10', '12.5']) { await typeAmount(view, text); await change({}) }
    for (const text of ['Team lunch', 'Card purchase']) { await typeDescription(view, text); await change({}) }
    expect(dirty).toHaveBeenLastCalledWith(false)
    await press(view, 'button', 'Cancel')
    expect(alert).not.toHaveBeenCalled()
    expect(draft(view)).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
  })

  it('has nothing to save when only somebody else changed the transaction', async () => {
    const { view, save, dirty, change } = await openManual()
    await change({ editedSettlementAmount: -7.5, description: 'Dinner with Bruno', transactionDate: '2026-07-16T10:00:00.000Z' })
    expect((Object.keys(fields) as FieldName[]).map((name) => fields[name].value(view))).toEqual(['7.5', 'Dinner with Bruno', '2026-07-16'])
    await saveChanges(view)
    expect(save).not.toHaveBeenCalled()
    expect(dirty).not.toHaveBeenCalledWith(true)
  })

  it('asks what the account was charged no more once somebody else said so', async () => {
    const { view, save, change } = await openManual({ dateEditable: false, settlementAmount: -42.5, settlementCurrencyKey: { code: 'USD' }, appuserSettlementAmount: null, fxStatus: 'missing' })
    await typeDescription(view, 'Team lunch')
    await change({ settlementAmount: -40, settlementCurrencyKey: { code: 'EUR' }, appuserSettlementAmount: -40, fxStatus: undefined })
    expect(fields.amount.value(view)).toBe('40')
    expect(view.queryByLabelText('Amount charged in EUR')).toBeNull()
    await saveChanges(view)
    expect(save.mock.calls).toEqual([[41, undefined, 'Team lunch']])
  })

  it('wins over someone else who changed the same field', async () => {
    const { view, save, change } = await openManual()
    await typeDescription(view, 'Team lunch')
    await change({ description: 'Dinner with Bruno' })
    await saveChanges(view)
    expect(save).toHaveBeenCalledWith(41, undefined, 'Team lunch')
  })

  it.each(['network', 'error', 'cancelled'])('sends the same save again when it ended with "%s", whatever the list says by then', async (lost) => {
    const { view, save, change } = await openManual()
    save.mockResolvedValueOnce(lost)
    await typeAmount(view, '7.50')
    await typeDescription(view, 'Team lunch')
    await saveChanges(view)
    await change({ editedSettlementAmount: -7.5, description: 'Team lunch' })
    await saveChanges(view)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0])
  })

  it('sends a field put back after a save that may have arrived', async () => {
    const { view, save, dirty } = await openManual()
    const opened = { amount: view.getByTestId('transaction-edit-amount').props.value as string, date: view.getByLabelText('Date').props.value as string }
    save.mockResolvedValueOnce('network')
    await typeAmount(view, '7.50')
    await typeDescription(view, 'Team lunch')
    await typeDate(view, '2026-07-15')
    await saveChanges(view)
    await typeAmount(view, opened.amount)
    await typeDescription(view, 'Card purchase')
    await typeDate(view, opened.date)
    expect(dirty).toHaveBeenLastCalledWith(true)
    await saveChanges(view)
    expect(save).toHaveBeenLastCalledWith(41, `-${opened.amount}`, 'Card purchase', opened.date)
  })

  it('puts an amount back with the sign it had, when an earlier edit turned it around', async () => {
    const { view, save } = await openManual({ settlementAmount: 45, editedSettlementAmount: 45, uneditedSettlementAmount: -50 })
    save.mockResolvedValueOnce('network')
    await typeAmount(view, '20')
    await saveChanges(view)
    await typeAmount(view, '45')
    await saveChanges(view)
    expect(save.mock.calls).toEqual([[41, '-20', undefined], [41, '45', undefined]])
  })

  it('sends what the account was charged in its currency, when someone else has filled it in by then', async () => {
    const { view, save, change } = await openManual({ dateEditable: false, settlementAmount: -42.5, settlementCurrencyKey: { code: 'USD' }, appuserSettlementAmount: null, fxStatus: 'missing' })
    await fireEvent.changeText(view.getByLabelText('Amount charged in EUR'), '38.25')
    await change({ settlementAmount: -40, settlementCurrencyKey: { code: 'EUR' }, appuserSettlementAmount: -40, fxStatus: undefined })
    expect(view.getByLabelText('Amount charged in EUR').props.value).toBe('38.25')
    await press(view, 'button', 'Save amount')
    expect(save.mock.calls).toEqual([[41, '-38.25', undefined, undefined, 'EUR']])
  })

  it('leaves out a field put back after a refusal', async () => {
    const { view, save } = await openManual()
    save.mockResolvedValueOnce('read-only')
    await typeAmount(view, '7.50')
    await typeDescription(view, 'Team lunch')
    await saveChanges(view)
    await typeDescription(view, 'Card purchase')
    await saveChanges(view)
    expect(save).toHaveBeenLastCalledWith(41, '-7.50', undefined)
  })
})
