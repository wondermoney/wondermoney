import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { useState } from 'react'
import { Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import * as analytics from '@/lib/telemetry/analytics'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { localCalendarDay } from '@/lib/dates/transaction-date'
import { inTimeZone } from '@/test/time-zone'

import type { TransactionFilters } from './transactions-contract'
import { presetRange } from './transactions-date-range'
import { TransactionsScreen } from './transactions-screen'
import { mapTransactions } from './transactions-view-model'
import { estimatedTransactionFixture, nullishTransactionFixture, transactionFixture, unconvertedTransactionFixture } from './test-fixtures'

jest.mock('@/components/ui/date-field', () => jest.requireActual('./test-date-field'))
// The attachments section has its own tests; the screen test does not mount a query/runtime provider.
jest.mock('./transaction-attachments-section', () => ({ TransactionAttachmentsSection: () => null }))

type View = Awaited<ReturnType<typeof renderLoaded>>['view']

/**
 * Review/hidden toggles, the custom range and the loaded-result filters sit
 * behind one "Filters" control, so the screen opens on the list instead of on
 * a screenful of controls. Tests drive that control the way a person would.
 */
async function openFilters(view: View) {
  const control = view.queryByRole('button', { name: /^Filters$|\d+ filters?/ })
  if (control) await fireEvent.press(control)
}

/** The date range opens a sheet of presets and a custom range, as web's date-range picker does. */
async function openDateRange(view: View) {
  await fireEvent.press(view.getByRole('button', { name: /^Date range,/ }))
}

/** A row's own press target; its "…" menu is named "Actions for …". */
const row = (name: string) => new RegExp(`^${name},`)

/**
 * Row checkboxes only exist in selection mode, which starts from a row's "…"
 * menu (that row comes selected). Unchecking it leaves the mode open with
 * nothing selected, so each test picks its own rows.
 */
async function startSelecting(view: View, rowName = 'Corner shop') {
  expect(view.queryByRole('button', { name: 'Select' })).not.toBeOnTheScreen()
  await fireEvent.press(view.getByRole('button', { name: `Actions for ${rowName}` }))
  await fireEvent.press(view.getByRole('menuitem', { name: 'Select' }))
  expect(view.getByRole('checkbox', { name: `Select ${rowName}` })).toBeChecked()
  await fireEvent.press(view.getByRole('checkbox', { name: `Select ${rowName}` }))
}

/** A select row opens a sheet of radio options. */
async function choose(view: View, field: string, option: string) {
  await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${field},`) }))
  await fireEvent.press(view.getByRole('radio', { name: option }))
}

/** A field that takes several values opens a list of checkboxes under itself. */
async function expand(view: View, field: string) {
  await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${field},`) }))
}

const loadedCategories = { status: 'loaded' as const, categories: [{ id: 7, name: 'Groceries', system: true, color: '#DDEEFF', glyph: '◇', countsAsSpending: true, children: [{ id: 8, name: 'Cafes', system: true, color: null, glyph: '□', countsAsSpending: true, children: [] }] }] }

const renderLoaded = async (transactions = [transactionFixture], filters: React.ComponentProps<typeof TransactionsScreen>['filters'] = {}, extra: Partial<React.ComponentProps<typeof TransactionsScreen>> = {}, language = 'en') => {
  const i18n = await initMobileI18n(language)
  const mark = jest.fn().mockResolvedValue('success')
  const changeFilters = jest.fn()
  const bulkReview = jest.fn().mockResolvedValue('success')
  const assignCategory = jest.fn().mockResolvedValue('success')
  const setHidden = jest.fn().mockResolvedValue('success')
  const editAmount = jest.fn().mockResolvedValue('success')
  const categories = loadedCategories
  const screen = (pending = false) => <I18nextProvider i18n={i18n}><TransactionsScreen state={{ status: 'loaded', transactions: mapTransactions({ transactions }), refreshing: false }} filters={filters} categories={categories} pending={pending} onBack={jest.fn()} onFiltersChange={changeFilters} onRefresh={jest.fn()} onMarkReviewed={mark} onBulkReview={bulkReview} onAssignCategory={assignCategory} onSetHidden={setHidden} onEditAmount={editAmount} {...extra} /></I18nextProvider>
  const view = await render(screen())
  return { view, mark, bulkReview, assignCategory, setHidden, editAmount, changeFilters, i18n, screen }
}

describe('TransactionsScreen', () => {
  it('keeps its date range when the transactions arrive after the page', async () => {
    const i18n = await initMobileI18n('en')
    const page = (state: React.ComponentProps<typeof TransactionsScreen>['state']) => <I18nextProvider i18n={i18n}><TransactionsScreen state={state} filters={{}} categories={loadedCategories} pending={false} onBack={jest.fn()} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} onBulkReview={jest.fn()} /></I18nextProvider>
    const view = await render(page({ status: 'loading' }))
    await view.rerender(page({ status: 'loaded', transactions: mapTransactions({ transactions: [transactionFixture] }), refreshing: false }))
    expect(view.getByRole('button', { name: /^Date range,/ })).toBeOnTheScreen()
  })

  it('shows localized scan information and progressively discloses read-only detail', async () => {
    const { view, mark } = await renderLoaded()
    expect(view.getByText('Corner shop')).toBeOnTheScreen()
    // Web's ledger row: the account, then the category, then the review state.
    expect(view.getByText('Daily account')).toBeOnTheScreen()
    expect(view.getByText('Groceries')).toBeOnTheScreen()
    expect(view.getByText('Needs review')).toBeOnTheScreen()
    expect(view.getByText('July 2026')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: /Corner shop.*Credit/ })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    expect(view.getByText('CARD PURCHASE 1234')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Mark as reviewed' }))
    expect(mark).toHaveBeenCalledWith(41)
  })
  it('never exposes review mutation for negative synthetic initial balances', async () => {
    const { view } = await renderLoaded([{ ...transactionFixture, transactionKey: -9, description: 'Initial balance', transactionMerchantKey: undefined, reviewed: true }])
    await fireEvent.press(view.getByRole('button', { name: row('Opening balance') }))
    expect(view.queryByRole('button', { name: 'Mark as reviewed' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit amount' })).not.toBeOnTheScreen()
    expect(view.queryByRole('checkbox')).not.toBeOnTheScreen()
  })

  it('offers to create a rule from a row, pre-filled from the transaction', async () => {
    const onCreateRule = jest.fn()
    const { view } = await renderLoaded([transactionFixture], {}, { onCreateRule })
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    await fireEvent.press(view.getByRole('button', { name: 'Create rule' }))
    expect(onCreateRule).toHaveBeenCalledWith(expect.objectContaining({ id: 41, merchant: 'Corner shop', categoryId: 3 }))
  })

  it('labels a split row with the number of categories it is shared over', async () => {
    const splits = [
      { transactionSplitKey: 1, amount: -6.25, appuserAmount: -6.25, category: { categoryKey: 3, name: 'Groceries', isSystemCategory: true }, notes: null, position: 0 },
      { transactionSplitKey: 2, amount: -6.25, appuserAmount: -6.25, category: { categoryKey: 4, name: 'Household', isSystemCategory: false }, notes: null, position: 1 },
    ]
    const { view } = await renderLoaded([{ ...transactionFixture, splits }])
    expect(view.getByText('Split · 2 categories')).toBeOnTheScreen()
    // The lines are in the row's detail, with the note when there is one.
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    expect(view.getByText('Split lines')).toBeOnTheScreen()
    expect(view.getByText('Household')).toBeOnTheScreen()
  })

  it('marks an installment row "3/12" and names it, and leaves an ordinary row unmarked', async () => {
    const installment = { installmentPlanKey: 11, installmentNumber: 3, installmentCount: 12 }
    const onOpenInstallmentPlan = jest.fn()
    const { view } = await renderLoaded([{ ...transactionFixture, installment }, { ...transactionFixture, transactionKey: 42, transactionMerchantKey: { name: 'Bakery' } }], {}, { onOpenInstallmentPlan })
    expect(view.getByText('3/12')).toBeOnTheScreen()
    expect(view.getAllByTestId('installment-badge')).toHaveLength(1)
    expect(view.getByRole('button', { name: /^Corner shop, Installment 3 of 12,/ })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: row('Bakery') }).props.accessibilityLabel).not.toMatch(/Installment/)
    await fireEvent.press(view.getByRole('button', { name: /^Corner shop,/ }))
    await fireEvent.press(view.getByRole('button', { name: 'View installment plan' }))
    expect(onOpenInstallmentPlan).toHaveBeenCalledWith(expect.objectContaining({ id: 41, installment }))
  })

  it('shows the split of another member’s loan repayment under the app’s own label', async () => {
    const loanRepayment = { loanKey: 2, loanKeys: [2], loanName: 'server label', loanNameHidden: true, principalAmount: 94, interestAmount: 5, feeAmount: 1, spendingAmount: 6 }
    const { view } = await renderLoaded([{ ...transactionFixture, loanRepayment } as typeof transactionFixture])
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    expect(view.getByText(/^Loan repayment · .*6\.00 interest and fees$/)).toBeOnTheScreen()
    expect(view.queryByText(/server label/)).not.toBeOnTheScreen()
  })

  it.each([
    ['in the reader’s currency', transactionFixture, 12.5, /^Car · needs review, all €12\.50 counts as spending$/],
    ['in its own currency when no rate converts it', { ...unconvertedTransactionFixture, transactionMerchantKey: { name: 'Corner shop' } }, 0, /^Car · needs review, all ¥10,000 counts as spending$/],
  ])('says the whole payment of a paused repayment counts as spending, %s', async (_case, transaction, spendingAmount, expected) => {
    const loanRepayment = { loanKey: 2, loanKeys: [2], loanName: 'Car', paused: true, principalAmount: 94, interestAmount: 5, feeAmount: 1, spendingAmount }
    const { view } = await renderLoaded([{ ...transaction, loanRepayment } as typeof transactionFixture])
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    expect(view.getByText(expected)).toBeOnTheScreen()
    expect(view.queryByText(/interest and fees/)).not.toBeOnTheScreen()
  })

  it('opens the split editor from a row’s detail', async () => {
    const onSaveSplit = jest.fn().mockResolvedValue('success')
    const { view } = await renderLoaded([transactionFixture], {}, { onSaveSplit })
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    await fireEvent.press(view.getByRole('button', { name: 'Split' }))
    expect(view.getByRole('header', { name: 'Split transaction' })).toBeOnTheScreen()
    expect(view.getByTestId('transaction-split-save')).toBeDisabled()
  })

  describe('expense groups', () => {
    const groupLine = (key: number, memberKey: number, name: string, position: number) => ({
      transactionSplitKey: key, amount: -6.25, appuserAmount: -6.25, category: { categoryKey: 3, name: 'Groceries', isSystemCategory: true }, notes: null, position,
      expenseGroupMember: { expenseGroupKey: 4, expenseGroupMemberKey: memberKey, isHouseholdMember: memberKey === 1, name },
    })
    const sharedRow = { ...transactionFixture, splits: [groupLine(1, 1, 'Ana', 0), groupLine(2, 3, 'Sam', 1)] }

    it('offers "Split with group" on an ordinary row', async () => {
      const onSplitWithGroup = jest.fn()
      const { view } = await renderLoaded([transactionFixture], {}, { onSplitWithGroup, onSaveSplit: jest.fn() })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByRole('button', { name: 'Split' })).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Split with group' }))
      expect(onSplitWithGroup).toHaveBeenCalledWith(expect.objectContaining({ id: 41 }))
    })

    it('shows a shared row’s shares read-only, with "Edit shares" and no split editor', async () => {
      const onSplitWithGroup = jest.fn()
      const { view } = await renderLoaded([sharedRow], {}, { onSplitWithGroup, onSaveSplit: jest.fn() })
      expect(view.getByText('Shared in a group')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByTestId('transaction-group-shares')).toBeOnTheScreen()
      expect(view.getByText('Sam')).toBeOnTheScreen()
      expect(view.getByText('Not in the household')).toBeOnTheScreen()
      // The split is the group's: the split editor is not offered.
      expect(view.queryByRole('button', { name: 'Edit split' })).not.toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Split' })).not.toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Edit shares' }))
      expect(onSplitWithGroup).toHaveBeenCalledWith(expect.objectContaining({ id: 41 }))
    })

    it('shows a viewer the shares and no group action', async () => {
      const { view } = await renderLoaded([sharedRow])
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByTestId('transaction-group-shares')).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Edit shares' })).not.toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Split with group' })).not.toBeOnTheScreen()
    })
  })

  describe('reimbursements', () => {
    const expenseRow = { ...transactionFixture, transactionKey: 41, settlementAmount: -50, appuserSettlementAmount: -50 }
    const refundRow = { ...transactionFixture, transactionKey: 90, transactionTypeKey: { name: 'credit' }, transactionMerchantKey: { name: 'Refund desk' }, settlementAmount: 20, appuserSettlementAmount: 20 }
    const side = (key: number, merchantName: string, amount: number) => ({ transactionKey: key, accountKey: 7, accountName: 'Daily account', description: null, merchantName, transactionDate: '2026-07-18T10:00:00.000Z', settlementAmount: amount, currencyCode: 'EUR' })
    const link = (amount = 20, key = 5) => ({ transactionReimbursementKey: key, amount, currencyCode: 'EUR', createdAt: '2026-07-20T10:00:00.000Z', expense: side(41, 'Corner shop', -50), reimbursement: side(90, 'Refund desk', 20) })

    it('badges a linked expense as reimbursed (in part until covered) and a linked refund as a reimbursement', async () => {
      const { view } = await renderLoaded([
        { ...expenseRow, reimbursements: [link()] },
        { ...refundRow, reimbursements: [link()] },
        { ...expenseRow, transactionKey: 43, transactionMerchantKey: { name: 'Shoe shop' }, reimbursements: [{ ...link(50, 6), expense: side(43, 'Shoe shop', -50) }] },
        { ...expenseRow, transactionKey: 44, transactionMerchantKey: { name: 'Bakery' } },
      ])
      expect(view.getByText('Partly reimbursed')).toBeOnTheScreen()
      expect(view.getByText('Reimbursement')).toBeOnTheScreen()
      expect(view.getByText('Reimbursed')).toBeOnTheScreen()
      expect(view.getAllByTestId('transaction-reimbursement-badge')).toHaveLength(3)
      expect(view.getByRole('button', { name: /^Shoe shop,.*Reimbursed/ })).toBeOnTheScreen()
    })

    it('reads a row from an older server, with no links field, as unlinked', async () => {
      const { view } = await renderLoaded([expenseRow])
      expect(view.queryByTestId('transaction-reimbursement-badge')).not.toBeOnTheScreen()
    })

    it('offers "Mark as reimbursement" on money in only, never on an expense or a transfer', async () => {
      const onMarkReimbursement = jest.fn()
      const { view } = await renderLoaded([refundRow, expenseRow, { ...refundRow, transactionKey: 91, transactionTypeKey: { name: 'TRANSFER_IN' }, transactionMerchantKey: { name: 'Savings' } }], {}, { onMarkReimbursement })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.queryByRole('button', { name: 'Mark as reimbursement' })).not.toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: row('Savings') }))
      expect(view.queryByRole('button', { name: 'Mark as reimbursement' })).not.toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: row('Refund desk') }))
      await fireEvent.press(view.getByRole('button', { name: 'Mark as reimbursement' }))
      expect(onMarkReimbursement).toHaveBeenCalledWith(expect.objectContaining({ id: 90 }))
    })

    it('lists who reimbursed an expense, and opens the other side in place when it is loaded', async () => {
      const onOpenTransaction = jest.fn()
      const { view } = await renderLoaded([{ ...expenseRow, reimbursements: [link()] }, { ...refundRow, reimbursements: [link()] }], {}, { onOpenTransaction })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByText('Reimbursed by')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('link', { name: 'Open Refund desk' }))
      // The refund's own detail is open now, naming what it reimburses.
      expect(view.getByText('Reimburses')).toBeOnTheScreen()
      expect(view.getByRole('link', { name: 'Open Corner shop' })).toBeOnTheScreen()
      expect(onOpenTransaction).not.toHaveBeenCalled()
    })

    it('hands a link to a row that is not loaded to the route', async () => {
      const onOpenTransaction = jest.fn()
      const { view } = await renderLoaded([{ ...expenseRow, reimbursements: [link()] }], {}, { onOpenTransaction })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('link', { name: 'Open Refund desk' }))
      expect(onOpenTransaction).toHaveBeenCalledWith(expect.objectContaining({ transactionKey: 90, accountKey: 7 }))
    })

    it('shows an expired refund on the expense and lets the user free the link amount', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
      const onUnlinkReimbursement = jest.fn().mockResolvedValue('success')
      const { view } = await renderLoaded([{ ...expenseRow, reimbursements: [{ ...link(50), expired: true }] }], {}, { onUnlinkReimbursement })
      expect(view.getByText('Expired reimbursement')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByText(/Unlink expired entries to free their amounts/)).toBeOnTheScreen()
      expect(view.queryByRole('link', { name: 'Open Refund desk' })).not.toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Unlink Refund desk' }))
      expect(alert).toHaveBeenCalledWith('Unlink this reimbursement?', 'This removes the expired link with Refund desk and frees €50.00.', expect.any(Array))
      const buttons = alert.mock.calls[0]![2] as { text: string; onPress?: () => void }[]
      await act(async () => { buttons.find((button) => button.text === 'Unlink')?.onPress?.() })
      expect(onUnlinkReimbursement).toHaveBeenCalledWith(41, 5)
      alert.mockRestore()
    })

    it('unlinks from the detail only after confirmation, and words a failure', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
      const onUnlinkReimbursement = jest.fn().mockResolvedValue('not-found')
      const { view } = await renderLoaded([{ ...expenseRow, reimbursements: [link()] }], {}, { onUnlinkReimbursement })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Unlink Refund desk' }))
      expect(onUnlinkReimbursement).not.toHaveBeenCalled()
      expect(alert).toHaveBeenCalledWith('Unlink this reimbursement?', expect.stringContaining('Refund desk'), expect.any(Array))
      const buttons = alert.mock.calls[0]![2] as { text: string; onPress?: () => void }[]
      await act(async () => { buttons.find((button) => button.text === 'Unlink')?.onPress?.() })
      expect(onUnlinkReimbursement).toHaveBeenCalledWith(41, 5)
      expect(await view.findByText('That transaction or link is no longer available. Refresh and try again.')).toBeOnTheScreen()
      alert.mockRestore()
    })

    it('opens on the row a followed link points at', async () => {
      const { view } = await renderLoaded([expenseRow, { ...refundRow, reimbursements: [link()] }], {}, { focusTransactionId: 90 })
      expect(view.getByText('Reimburses')).toBeOnTheScreen()
    })
  })

  it('with nothing recorded yet, offers the first transactions: one to add, or a statement to import', async () => {
    const i18n = await initMobileI18n('en')
    const onCreate = jest.fn()
    const onImport = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><TransactionsScreen state={{ status: 'loaded', transactions: [], refreshing: false }} accountCount={1} filters={{}} onBack={jest.fn()} onCreate={onCreate} onImport={onImport} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} /></I18nextProvider>)
    expect(view.getByText('No transactions yet')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Import a statement' }))
    expect(onImport).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('first-transactions-add'))
    expect(onCreate).toHaveBeenCalledTimes(1)
  })

  it('when a filter matches nothing on a ledger that has transactions, keeps the filters and offers to clear them, not the first transactions', async () => {
    const { view, changeFilters } = await renderLoaded([], { fromDate: '2026-10-01T00:00:00.000Z', toDate: '2026-11-30T23:59:59.999Z', categoryIds: [7] }, { accountCount: 1, hasAnyTransactions: true, onCreate: jest.fn(), onImport: jest.fn() })
    expect(view.getByText('No matching transactions')).toBeOnTheScreen()
    expect(view.queryByText('No transactions yet')).not.toBeOnTheScreen()
    expect(view.queryByTestId('first-transactions-add')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: /^Date range,/ })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Clear filters' }))
    expect(changeFilters).toHaveBeenCalledWith({ fromDate: '2026-10-01T00:00:00.000Z', toDate: '2026-11-30T23:59:59.999Z' })
  })

  it('when every row is older than the date range, says nothing matches and keeps the date range, with no filter to clear', async () => {
    const { view } = await renderLoaded([], { fromDate: '2026-10-01T00:00:00.000Z', toDate: '2026-11-30T23:59:59.999Z' }, { accountCount: 1, hasAnyTransactions: true, onCreate: jest.fn() })
    expect(view.getByText('No matching transactions')).toBeOnTheScreen()
    expect(view.getByText('Try a broader date range.')).toBeOnTheScreen()
    expect(view.queryByTestId('first-transactions-add')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: /^Date range,/ })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Clear filters' })).not.toBeOnTheScreen()
  })

  it('clears everything a report limited the list to along with the filters, leaving only the dates it shows', async () => {
    const dates = { fromDate: '2026-11-01T00:00:00.000Z', toDate: '2026-11-30T23:59:59.999Z', timeZone: 'Europe/Lisbon', limit: 100 as const }
    const fromReport = { ...dates, categoryIds: [7], merchantIds: [12], memberCurrency: 'USD', statuses: ['BOOKED' as const], direction: 'out' as const, excludeNonSpending: true, excludeTransfers: true }
    const reportSource = { report: 'spending-by-category' as const, asCounted: true, totalAmount: 0, completeness: null, merchants: [] }
    const { view, changeFilters } = await renderLoaded([], fromReport, { accountCount: 1, hasAnyTransactions: true, reportSource })
    expect(view.getByTestId('transactions-report')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Clear filters' }))
    expect(changeFilters).toHaveBeenCalledWith(dates)
  })

  it('with a filter set on a ledger whose only rows are opening balances, keeps the filters rather than the first-run copy, as web does', async () => {
    const { view } = await renderLoaded([], { categoryIds: [7] }, { accountCount: 1, hasAnyTransactions: false, onCreate: jest.fn() })
    expect(view.getByText('No matching transactions')).toBeOnTheScreen()
    expect(view.getByText('Try a broader date range or clear the filters.')).toBeOnTheScreen()
    expect(view.queryByTestId('first-transactions-add')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Clear filters' })).toBeOnTheScreen()
  })

  it('with no transaction at all on the default 60 days, offers the first ones', async () => {
    const { view } = await renderLoaded([], presetRange(60), { accountCount: 1, hasAnyTransactions: false, onCreate: jest.fn() })
    expect(view.getByText('No transactions yet')).toBeOnTheScreen()
    expect(view.getByTestId('first-transactions-add')).toBeOnTheScreen()
  })

  it('with nothing recorded yet and no statement import on the server, offers only adding one', async () => {
    const i18n = await initMobileI18n('en')
    const onCreate = jest.fn()
    const noImport = await render(<I18nextProvider i18n={i18n}><TransactionsScreen state={{ status: 'loaded', transactions: [], refreshing: false }} accountCount={1} filters={{}} onBack={jest.fn()} onCreate={onCreate} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} /></I18nextProvider>)
    expect(noImport.queryByRole('button', { name: 'Import a statement' })).not.toBeOnTheScreen()
    expect(noImport.getByTestId('first-transactions-add')).toBeOnTheScreen()
  })

  it('offers create, import, and scan-receipt actions when handlers are provided, and omits them when not', async () => {
    const i18n = await initMobileI18n('en')
    const onCreate = jest.fn()
    const onImport = jest.fn()
    const onScanReceipt = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><TransactionsScreen state={{ status: 'loaded', transactions: mapTransactions({ transactions: [transactionFixture] }), refreshing: false }} filters={{}} onBack={jest.fn()} onCreate={onCreate} onImport={onImport} onScanReceipt={onScanReceipt} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} /></I18nextProvider>)
    // Adding is the title action; import and scan sit behind the title row's overflow menu.
    expect(view.getByTestId('transactions-create')).toHaveProp('accessibilityLabel', 'Add transaction')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    expect(onCreate).toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Import or scan' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Import transactions' }))
    expect(onImport).toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Import or scan' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Scan receipt' }))
    expect(onScanReceipt).toHaveBeenCalled()

    const bare = await render(<I18nextProvider i18n={i18n}><TransactionsScreen state={{ status: 'loaded', transactions: mapTransactions({ transactions: [transactionFixture] }), refreshing: false }} filters={{}} onBack={jest.fn()} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} /></I18nextProvider>)
    expect(bare.queryByRole('button', { name: 'Add transaction' })).not.toBeOnTheScreen()
    expect(bare.queryByRole('button', { name: 'Import or scan' })).not.toBeOnTheScreen()
    expect(bare.queryByRole('button', { name: 'Import transactions' })).not.toBeOnTheScreen()
    expect(bare.queryByRole('button', { name: 'Scan receipt' })).not.toBeOnTheScreen()
  })

  it('opens a row menu from the "…" control with the row actions', async () => {
    const { view, mark, editAmount } = await renderLoaded()
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as reviewed' }))
    expect(mark).toHaveBeenCalledWith(41)
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit amount' }))
    expect(view.getByLabelText('Transaction amount')).toBeOnTheScreen()
    expect(editAmount).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
    // Selection mode starts from the row's menu; there is no toolbar toggle beside Filters.
    await fireEvent.press(view.getByRole('menuitem', { name: 'Select' }))
    expect(view.getByRole('checkbox', { name: 'Select Corner shop' })).toBeChecked()
  })

  it('offers no change on a row of an account the caller can only view, only its details', async () => {
    const other = { ...transactionFixture, transactionKey: 42, transactionMerchantKey: { ...transactionFixture.transactionMerchantKey, name: 'Bakery' }, accountKey: { ...transactionFixture.accountKey, accountKey: 8, accountName: 'Mine' } }
    const extra = { onSetTags: jest.fn(), onCreateTag: jest.fn(), onSaveSplit: jest.fn(), onDeleteOne: jest.fn(), onCreateRule: jest.fn(), onMarkReimbursement: jest.fn(), onSetTransfer: jest.fn(), readOnlyAccountIds: new Set([7]) }
    const { view } = await renderLoaded([transactionFixture, other], {}, extra)
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
    expect(view.getAllByRole('menuitem').map((item) => item.props.accessibilityLabel)).toEqual(['Show details'])
    await fireEvent.press(view.getByRole('menuitem', { name: 'Show details' }))
    expect(view.queryByRole('button', { name: 'Mark as reviewed' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit amount' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit tags' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Create rule' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /^Split/ })).not.toBeOnTheScreen()
    // The writable account's row keeps its actions, and is the only one selection can reach.
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Bakery' }))
    expect(view.getByRole('menuitem', { name: 'Edit amount' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('menuitem', { name: 'Select' }))
    expect(view.getByRole('checkbox', { name: 'Select Bakery' })).toBeChecked()
    expect(view.queryByRole('checkbox', { name: 'Select Corner shop' })).not.toBeOnTheScreen()
  })

  it('offers no selection at all when every row is on a view-only account', async () => {
    const { view } = await renderLoaded([transactionFixture], {}, { readOnlyAccountIds: new Set([7]) })
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
    expect(view.queryByRole('menuitem', { name: 'Select' })).not.toBeOnTheScreen()
  })

  it('leads with the figures, and the review count opens the rows it counts', async () => {
    const lead = { flows: { status: 'loaded' as const, value: { moneyIn: 8724, moneyOut: 5778.93, currency: 'EUR' } }, reviewCount: { status: 'loaded' as const, value: 7 } }
    const { view, changeFilters } = await renderLoaded([transactionFixture], { limit: 100 }, { lead, total: 95, freshness: { kind: 'updated', at: new Date(Date.now() - 86_400_000).toISOString() } })
    expect(view.getByText('Balances updated 1 day ago')).toBeOnTheScreen()
    expect(view.getByText('Transactions in view')).toBeOnTheScreen()
    expect(view.getByText('95')).toBeOnTheScreen()
    expect(view.getByText('Money in')).toBeOnTheScreen()
    expect(view.getByText('Money out')).toBeOnTheScreen()
    expect(view.getByText(/Transfers between your own accounts/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: '7 need review. Review them' }))
    // The rows it counted: any date, transfers left out.
    expect(changeFilters).toHaveBeenCalledWith({ excludeTransfers: true, limit: 100, needsReview: true })
  })

  it('drops the review line when nothing needs review', async () => {
    const lead = { flows: { status: 'loaded' as const, value: { moneyIn: 0, moneyOut: 0, currency: 'EUR' } }, reviewCount: { status: 'loaded' as const, value: 0 } }
    const { view } = await renderLoaded([transactionFixture], {}, { lead, total: 1 })
    expect(view.getByTestId('transactions-lead')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /Review them/ })).not.toBeOnTheScreen()
    expect(view.queryByText(/need review/)).not.toBeOnTheScreen()
  })

  it('labels money in and out with the currency their own response names', async () => {
    const lead = { flows: { status: 'loaded' as const, value: { moneyIn: 1200, moneyOut: 450, currency: 'USD' } }, reviewCount: { status: 'loaded' as const, value: 0 } }
    const { view } = await renderLoaded([transactionFixture], {}, { lead, total: 1 })
    expect(view.getByTestId('transactions-lead')).toHaveTextContent(/\$/)
    expect(view.getByTestId('transactions-lead')).not.toHaveTextContent(/€/)
  })

  it('draws no lead on one account\'s list, and names the account in the back link only', async () => {
    const lead = { flows: { status: 'loading' as const }, reviewCount: { status: 'loading' as const } }
    const { view } = await renderLoaded([transactionFixture], {}, { lead, perAccount: true, accountName: 'Daily account' })
    expect(view.queryByTestId('transactions-lead')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back' })).toBeOnTheScreen()
    // The back link carries the name; no subtitle repeats it.
    expect(view.getAllByText('Daily account')).toHaveLength(1)
  })

  describe('a changed transaction that would leave the list', () => {
    /** The list as its page shows it, with one transaction being edited and its description changed. */
    const editInList = async (initial: TransactionFilters) => {
      const i18n = await initMobileI18n('en')
      const changed = jest.fn()
      const reviewed = jest.fn().mockResolvedValue('success')
      function Ledger() {
        const [filters, setFilters] = useState(initial)
        return (
          <TransactionsScreen
            filters={filters}
            onBack={jest.fn()}
            onEditAmount={jest.fn()}
            onFiltersChange={(next) => { changed(next); setFilters(next) }}
            onMarkReviewed={reviewed}
            onRefresh={jest.fn()}
            state={{ status: 'loaded', refreshing: false, transactions: mapTransactions({ transactions: [{ ...transactionFixture, reviewed: false }] }) }}
          />
        )
      }
      const view = await render(<I18nextProvider i18n={i18n}><Ledger /></I18nextProvider>)
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: /^Edit (transaction|amount)$/ }))
      await fireEvent.changeText(view.getByLabelText('Transaction description'), 'Team lunch')
      const draft = () => view.queryByLabelText('Transaction description', { includeHiddenElements: true })?.props.value as string | undefined
      return { view, changed, reviewed, draft }
    }
    const answer = (style: 'cancel' | 'destructive') => jest.spyOn(Alert, 'alert').mockReset()
      .mockImplementation((_title, _message, buttons) => buttons?.find((button) => button.style === style)?.onPress?.())
    afterEach(() => jest.restoreAllMocks())

    it('is asked about before a merchant search, which goes back to what it was when the person stays', async () => {
      const { view, changed, draft } = await editInList({ merchantSearch: 'shop' })
      const alert = answer('cancel')
      await openFilters(view)
      await fireEvent.changeText(view.getByLabelText('Merchant'), 'bakery')
      await waitFor(() => expect(view.getByLabelText('Merchant').props.value).toBe('shop'))
      expect(alert).toHaveBeenCalledTimes(1)
      expect(changed).not.toHaveBeenCalled()
      expect(draft()).toBe('Team lunch')

      answer('destructive')
      await fireEvent.changeText(view.getByLabelText('Merchant'), 'bakery')
      await waitFor(() => expect(changed).toHaveBeenCalledWith({ merchantSearch: 'bakery' }))
      expect(view.getByLabelText('Merchant').props.value).toBe('bakery')
      expect(draft()).toBeUndefined()
    })

    const reviewFromMenu = async (view: View) => {
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as reviewed' }))
    }
    it('is asked about before it is marked as reviewed in the list of those to review', async () => {
      const { view, reviewed, draft } = await editInList({ needsReview: true })
      const alert = answer('cancel')
      await reviewFromMenu(view)
      expect(alert).toHaveBeenCalledTimes(1)
      expect(reviewed).not.toHaveBeenCalled()
      expect(draft()).toBe('Team lunch')

      answer('destructive')
      await reviewFromMenu(view)
      await waitFor(() => expect(reviewed).toHaveBeenCalledWith(41))
      expect(draft()).toBeUndefined()
    })

    it('is marked as reviewed without a question where it stays in the list', async () => {
      const { view, reviewed, draft } = await editInList({})
      const alert = answer('cancel')
      await reviewFromMenu(view)
      await waitFor(() => expect(reviewed).toHaveBeenCalledWith(41))
      expect(alert).not.toHaveBeenCalled()
      expect(draft()).toBe('Team lunch')
    })
  })

  describe('edit amount', () => {
    /** Cancel on a changed transaction, and "Discard changes" to what it asks. */
    const cancelAndDiscard = async (view: View) => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementationOnce((_title, _message, buttons) => buttons?.find(({ style }) => style === 'destructive')?.onPress?.())
      await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
      expect(alert).toHaveBeenCalledTimes(1)
      alert.mockRestore()
    }

    it('saves a corrected manual date without resubmitting its amount', async () => {
      const { view, editAmount, i18n } = await renderLoaded([{ ...transactionFixture, dateEditable: true }])
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit transaction' }))
      const date = view.getByLabelText(i18n.t('transactionCreate.date'))
      await fireEvent.changeText(date, '2026-08-01')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))

      expect(editAmount).toHaveBeenCalledWith(41, undefined, undefined, '2026-08-01')
    })

    describe('the date of a bank transaction', () => {
      const bankRow = { ...transactionFixture, bankSynced: true, dateEditable: false, ownDateEditable: true, bankTransactionDate: null, transactionDate: '2026-06-15T00:00:00.000Z' }
      const editor = async (...args: Parameters<typeof renderLoaded>) => {
        const rendered = await renderLoaded(...args)
        await fireEvent.press(rendered.view.getByRole('button', { name: row('Corner shop') }))
        await fireEvent.press(rendered.view.getByRole('button', { name: 'Edit transaction' }))
        return { ...rendered, date: () => rendered.view.getByLabelText('Date') }
      }

      it('takes one of the person’s own, and shows the bank’s beside it only while they differ', async () => {
        const { view, editAmount, date } = await editor([bankRow])
        expect(view.queryByText(/Bank’s date/)).toBeNull()
        await fireEvent.changeText(date(), '2026-05-30')
        expect(view.getByText('Bank’s date: Jun 15, 2026')).toBeOnTheScreen()
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        expect(editAmount).toHaveBeenCalledWith(41, undefined, undefined, '2026-05-30')
      })

      it('goes back to the bank’s with null', async () => {
        const { view, editAmount, date } = await editor([{ ...bankRow, bankTransactionDate: '2026-06-17T00:00:00.000Z' }])
        await fireEvent.press(view.getByRole('button', { name: 'Use the bank’s date' }))
        expect(date()).toHaveDisplayValue('2026-06-17')
        expect(view.queryByText(/Bank’s date/)).toBeNull()
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        expect(editAmount).toHaveBeenCalledWith(41, undefined, undefined, null)
      })

      it('sends 31 days from the bank’s date and refuses 32', async () => {
        const { view, editAmount, date } = await editor([bankRow])
        await fireEvent.changeText(date(), '2026-05-14')
        expect(view.getByText('Choose a date within 31 days of the bank’s date.')).toBeOnTheScreen()
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        expect(editAmount).not.toHaveBeenCalled()
        await fireEvent.changeText(date(), '2026-05-15')
        expect(view.queryByText(/within 31 days/)).toBeNull()
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        expect(editAmount).toHaveBeenCalledWith(41, undefined, undefined, '2026-05-15')
      })

      it('refuses a day still to come', async () => {
        const now = new Date()
        const { view, date } = await editor([{ ...bankRow, transactionDate: `${localCalendarDay(now)}T00:00:00.000Z` }])
        await fireEvent.changeText(date(), localCalendarDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)))
        expect(view.getByText('The date can’t be in the future.')).toBeOnTheScreen()
        expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
      })

      it('leaves alone a date the bank has since moved away from', async () => {
        const { view, editAmount } = await editor([{ ...bankRow, bankTransactionDate: '2026-08-01T00:00:00.000Z' }])
        await fireEvent.changeText(view.getByLabelText('Transaction description'), 'Weekly shop')
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        expect(editAmount).toHaveBeenCalledWith(41, undefined, 'Weekly shop')
      })

      it.each([
        ['date-too-far', 'Choose a date within 31 days of the bank’s date.'],
        ['date-in-future', 'The date can’t be in the future.'],
      ])('says why the server refused it (%s)', async (result, words) => {
        const { view, date } = await editor([bankRow], {}, { onEditAmount: jest.fn().mockResolvedValue(result) })
        await fireEvent.changeText(date(), '2026-06-10')
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        expect(await view.findByText(words)).toBeOnTheScreen()
      })

      it('is not offered to someone who can only view the account, or by a server that does not say so', async () => {
        const viewer = await renderLoaded([bankRow], {}, { readOnlyAccountIds: new Set([bankRow.accountKey.accountKey]) })
        await fireEvent.press(viewer.view.getByRole('button', { name: row('Corner shop') }))
        expect(viewer.view.queryByRole('button', { name: 'Edit transaction' })).toBeNull()
        await viewer.view.unmount()

        const older = await renderLoaded([{ ...transactionFixture, bankSynced: true, dateEditable: false }])
        await fireEvent.press(older.view.getByRole('button', { name: row('Corner shop') }))
        await fireEvent.press(older.view.getByRole('button', { name: 'Edit amount' }))
        expect(older.view.queryByLabelText('Date')).toBeNull()
      })
    })

    it('does not offer amount editing when the handler is not provided', async () => {
      const i18n = await initMobileI18n('en')
      const view = await render(<I18nextProvider i18n={i18n}><TransactionsScreen state={{ status: 'loaded', transactions: mapTransactions({ transactions: [transactionFixture] }), refreshing: false }} filters={{}} onBack={jest.fn()} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} /></I18nextProvider>)
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.queryByRole('button', { name: 'Edit amount' })).not.toBeOnTheScreen()
    })

    it('opens a prefilled editor, submits the trimmed draft, and closes on success', async () => {
      const { view, editAmount } = await renderLoaded()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      const input = view.getByLabelText('Transaction amount')
      expect(input.props.value).toBe('12.5')
      const descriptionInput = view.getByLabelText('Transaction description')
      expect(descriptionInput.props.value).toBe('Card purchase')
      await fireEvent.changeText(input, '9.99')
      await fireEvent.changeText(descriptionInput, 'Corner shop groceries')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      expect(editAmount).toHaveBeenCalledWith(41, '9.99', 'Corner shop groceries')
      expect(view.queryByLabelText('Transaction amount')).not.toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Edit amount' })).toBeOnTheScreen()
    })

    it('saves a corrected description without resubmitting the amount', async () => {
      const { view, editAmount } = await renderLoaded()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction description'), 'Weekly shop')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))

      expect(editAmount).toHaveBeenCalledWith(41, undefined, 'Weekly shop')
    })

    it('pre-fills and reads the amount in the app language', async () => {
      const { view, editAmount, i18n } = await renderLoaded([transactionFixture], {}, {}, 'pt-PT')
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: i18n.t('transactions.editAmount') }))
      const input = view.getByLabelText(i18n.t('transactions.editAmountInput'))
      expect(input.props.value).toBe('12,5')
      await fireEvent.changeText(input, '-1.234,56')
      await fireEvent.press(view.getByRole('button', { name: i18n.t('transactions.saveAmount') }))
      expect(editAmount).toHaveBeenCalledWith(41, '1234.56', undefined)
    })

    const expense = { ...transactionFixture, appuserSettlementAmount: -50, settlementAmount: -50 }
    it.each([
      { name: 'an expense typed as shown', item: expense, typed: '45', sent: '-45' },
      { name: 'an expense typed with its sign', item: expense, typed: '-45', sent: '-45' },
      { name: 'an expense brought to zero', item: expense, typed: '-0', sent: '0' },
      { name: 'income typed with a minus', item: transactionFixture, typed: '-9.99', sent: '9.99' },
      { name: 'an expense an earlier edit turned into income', item: { ...expense, appuserSettlementAmount: 45, editedSettlementAmount: 45, settlementAmount: 45, uneditedSettlementAmount: -50 }, typed: '-45', sent: '-45' },
      { name: 'a row that had no amount', item: { ...transactionFixture, appuserSettlementAmount: 0, settlementAmount: 0 }, typed: '-3', sent: '-3' },
    ])('sends $name with the direction of the transaction', async ({ item, typed, sent }) => {
      const { view, editAmount } = await renderLoaded([item])
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), typed)
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).toHaveBeenCalledWith(41, sent, undefined)
    })

    /** The part of the screen that holds both the message and `control`. */
    const around = (message: ReturnType<View['getByText']>, control: { role: 'button'; name: string | RegExp }) => {
      let part = message.parent
      while (part && !within(part).queryByRole(control.role, { name: control.name })) part = part.parent
      return within(part!)
    }

    it('says a refused edit beside its Save, not above the list', async () => {
      const editAmount = jest.fn().mockResolvedValue('error')
      const { view } = await renderLoaded([transactionFixture], {}, { onEditAmount: editAmount })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '45')
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))

      const message = view.getByText('The selected transactions could not be changed. Try again')
      expect(around(message, { role: 'button', name: 'Save amount' }).queryByRole('button', { name: /^Date range,/ })).toBeNull()

      await cancelAndDiscard(view)
      expect(view.queryByText('The selected transactions could not be changed. Try again')).toBeNull()
    })

    const refuse = async (result: unknown, transaction: object = {}, props: object = {}) => {
      const { view } = await renderLoaded([{ ...transactionFixture, ...transaction } as typeof transactionFixture], {}, { onEditAmount: jest.fn().mockResolvedValue(result), ...props })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '45')
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      return view
    }
    const repays = { loanKey: 7, loanKeys: [7], loanName: 'Car', principalAmount: 94, interestAmount: 5, feeAmount: 1, spendingAmount: 6 }

    it('keeps the editor and what was typed when a question about the edit is cancelled', async () => {
      const view = await refuse('dismissed')
      expect(view.getByLabelText('Transaction amount')).toHaveDisplayValue('45')
      expect(view.getByRole('button', { name: 'Save amount' })).toBeEnabled()
      expect(view.queryByText(/reviewResult|could not be changed|cancelled/)).toBeNull()
    })

    it('names the most an amount can be', async () => {
      const view = await refuse({ max: 42.5, currency: 'EUR' })
      expect(view.getByText('The amount can be €42.50 at most, the original amount.')).toBeOnTheScreen()
    })

    it('never rounds the most an amount can be up to one that is refused again', async () => {
      const view = await refuse({ max: 12.345, currency: 'EUR' })
      expect(view.getByText('The amount can be €12.34 at most, the original amount.')).toBeOnTheScreen()
    })

    it.each([
      [[7], 'Open loan', /^This transaction pays a loan, .* Change the repayment in the loan first\.$/],
      [[7, 7], 'Open loan', /^This transaction pays a loan, /],
      // The other one may be another member's, and the one that refused.
      [[7, 8], 'Open loans', /^This transaction pays several loans, .* If one is another member’s, only they can change it\.$/],
    ])('sends a refused edit of a repayment to the loans %p', async (loanKeys, name, reason) => {
      const onOpenLoan = jest.fn()
      const view = await refuse('loan-repayment', { loanRepayment: { ...repays, loanKeys } }, { onOpenLoan })
      expect(view.getByText(reason)).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name }))
      expect(onOpenLoan).toHaveBeenCalledWith([...new Set(loanKeys)])
    })

    it('offers no loan the reader cannot open', async () => {
      const view = await refuse('loan-repayment', { loanRepayment: { ...repays, loanNameHidden: true } }, { onOpenLoan: jest.fn() })
      expect(view.getByText(/^This transaction pays another member’s loan, /)).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Open loan' })).toBeNull()
    })

    it('says a refused review on the row it was asked for, open or not', async () => {
      const { view } = await renderLoaded([transactionFixture], {}, { onMarkReviewed: jest.fn().mockResolvedValue('network') })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as reviewed' }))

      const message = view.getByText(/uncertain network result/)
      expect(around(message, { role: 'button', name: 'Actions for Corner shop' }).queryByRole('button', { name: /^Date range,/ })).toBeNull()
    })

    it('sends nothing when the amount typed is the one stored, with its sign or without', async () => {
      const { view, editAmount } = await renderLoaded([expense])
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      expect(view.getByLabelText('Transaction amount').props.value).toBe('50')
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '-50')
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).not.toHaveBeenCalled()
      expect(view.queryByLabelText('Transaction amount')).not.toBeOnTheScreen()
    })

    it('evaluates an expression typed into the amount editor', async () => {
      const { view, editAmount } = await renderLoaded()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      const input = view.getByLabelText('Transaction amount')
      await fireEvent.changeText(input, '12.40+3.15')
      expect(view.getByText('= 15.55')).toBeOnTheScreen()
      await fireEvent(input, 'blur')
      expect(view.getByLabelText('Transaction amount').props.value).toBe('15.55')
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).toHaveBeenCalledWith(41, '15.55', undefined)
    })

    it.each([['JPY', '33'], ['KWD', '33.333']])('evaluates it in the decimals of %s', async (code, expected) => {
      const { view, editAmount } = await renderLoaded([{ ...transactionFixture, accountKey: { ...transactionFixture.accountKey, currencyKey: { code } }, settlementCurrencyKey: { code } }])
      await fireEvent.press(view.getAllByRole('button', { name: /Corner shop/ })[0])
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '100/3')
      expect(view.getByText(`= ${expected}`)).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).toHaveBeenCalledWith(41, expected, undefined)
    })

    it('shows an error and does not submit an amount it cannot read', async () => {
      const { view, editAmount } = await renderLoaded()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '1.2.3')
      expect(view.getByText('Enter a number, like 12.50 or -12.50.')).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Save amount' })).toBeDisabled()
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).not.toHaveBeenCalled()
    })

    const waiting = { ...transactionFixture, accountKey: { ...transactionFixture.accountKey, currencyKey: { code: 'EUR' } }, appuserSettlementAmount: null, bankSynced: false, fxStatus: 'missing' as const, settlementAmount: -42.5, settlementCurrencyKey: { code: 'USD' } }
    it('asks what the account was charged for a purchase that is not converted', async () => {
      const { view, editAmount } = await renderLoaded([waiting])
      await fireEvent.press(view.getAllByRole('button', { name: /Corner shop/ })[0])
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      const input = view.getByLabelText('Amount charged in EUR')
      expect(input.props.value).toBe('')
      expect(view.queryByLabelText('Transaction amount')).not.toBeOnTheScreen()
      await fireEvent.changeText(input, '39.10')
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).toHaveBeenCalledWith(41, '-39.10', undefined, undefined, 'EUR')
    })

    it('reads a sum as the account was charged in the account\'s decimals', async () => {
      const { view, editAmount } = await renderLoaded([{ ...waiting, accountKey: { ...waiting.accountKey, currencyKey: { code: 'JPY' } } }])
      await fireEvent.press(view.getAllByRole('button', { name: /Corner shop/ })[0])
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Amount charged in JPY'), '100/3')
      expect(view.getByText('= 33')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).toHaveBeenCalledWith(41, '-33', undefined, undefined, 'JPY')
    })

    it.each([
      { name: 'an expense typed without its sign', item: waiting, typed: '38.25', sent: '-38.25' },
      { name: 'an expense an earlier edit turned into income', item: { ...waiting, editedSettlementAmount: 40, settlementAmount: 40, uneditedSettlementAmount: -42.5 }, typed: '38.25', sent: '-38.25' },
      { name: 'a refund typed with a minus', item: { ...waiting, settlementAmount: 42.5 }, typed: '-38.25', sent: '38.25' },
    ])('sends what the account was charged for $name with the direction of the transaction', async ({ item, typed, sent }) => {
      const { view, editAmount } = await renderLoaded([item])
      await fireEvent.press(view.getAllByRole('button', { name: /Corner shop/ })[0])
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Amount charged in EUR'), typed)
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(editAmount).toHaveBeenCalledWith(41, sent, undefined, undefined, 'EUR')
    })

    it('discards the draft on cancel without submitting', async () => {
      const { view, editAmount } = await renderLoaded()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '1')
      await cancelAndDiscard(view)
      expect(editAmount).not.toHaveBeenCalled()
      expect(view.queryByLabelText('Transaction amount')).not.toBeOnTheScreen()
      expect(view.queryByLabelText('Transaction description')).not.toBeOnTheScreen()
    })

    it('keeps the editor open and surfaces the result banner on a rejected edit', async () => {
      const { view, editAmount } = await renderLoaded()
      editAmount.mockResolvedValueOnce('error')
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit amount' }))
      await fireEvent.changeText(view.getByLabelText('Transaction amount'), '999999')
      await fireEvent.press(view.getByRole('button', { name: 'Save amount' }))
      expect(view.getByLabelText('Transaction amount')).toBeOnTheScreen()
      expect(view.getByRole('alert')).toBeOnTheScreen()
    })
  })

  it("leads each row with its category's icon, and shows the merchant's avatar with its details; the checkbox replaces the icon while selecting", async () => {
    const { view } = await renderLoaded()
    const hidden = { includeHiddenElements: true }
    expect(view.getByTestId('transaction-mark', hidden)).toBeOnTheScreen()
    expect(view.queryByTestId('transaction-merchant-avatar', hidden)).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
    expect(view.getByTestId('transaction-merchant-avatar', hidden)).toBeOnTheScreen()
    await startSelecting(view)
    expect(view.queryByTestId('transaction-mark', hidden)).not.toBeOnTheScreen()
    expect(view.getByRole('checkbox', { name: 'Select Corner shop' })).toBeOnTheScreen()
  })

  it('shows each day once', async () => {
    const { view } = await renderLoaded([
      { ...transactionFixture, transactionKey: 41, transactionDate: '2026-07-18T00:00:00.000Z' },
      { ...transactionFixture, transactionKey: 42, transactionDate: '2026-07-18T00:00:00.000Z' },
      { ...transactionFixture, transactionKey: 43, transactionDate: '2026-07-17T00:00:00.000Z' },
    ])
    const days = view.getAllByTestId('transaction-day', { includeHiddenElements: true })
    expect(days).toHaveLength(2)
    expect(days[0]).toHaveTextContent('18Jul')
    expect(days[1]).toHaveTextContent('17Jul')
  })

  it('shows row checkboxes only in selection mode', async () => {
    const { view } = await renderLoaded()
    expect(view.queryByRole('checkbox')).not.toBeOnTheScreen()
    await startSelecting(view)
    expect(view.getByRole('checkbox', { name: 'Select Corner shop' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Done' }))
    expect(view.queryByRole('checkbox')).not.toBeOnTheScreen()
  })

  it('selects only loaded persisted rows and assigns a category from the shared category model', async () => {
    const { view, assignCategory } = await renderLoaded()
    await startSelecting(view)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Corner shop' }))
    expect(view.getByText('1 transaction selected')).toBeOnTheScreen()
    expect(view.getByText(/not opening balances/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Choose category' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Assign Cafes' }))
    expect(assignCategory).toHaveBeenCalledWith([41], 8)
    expect(view.queryByText('1 transaction selected')).not.toBeOnTheScreen()
  })

  it('preserves selection after ambiguous failure and confirms a large category change with count and category', async () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({ ...transactionFixture, transactionKey: index + 1, description: `Row ${index}`, transactionMerchantKey: undefined }))
    const { view, assignCategory } = await renderLoaded(rows)
    await startSelecting(view, 'Row 0')
    assignCategory.mockResolvedValueOnce('network').mockResolvedValueOnce('success')
    for (let index = 0; index < 10; index += 1) await fireEvent.press(view.getByRole('checkbox', { name: `Select Row ${index}` }))
    await fireEvent.press(view.getByRole('button', { name: 'Choose category' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Assign Groceries' }))
    expect(view.getByText('Assign Groceries to 10 selected transactions? This also marks them as reviewed.')).toBeOnTheScreen()
    expect(assignCategory).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Row 9' }))
    expect(view.getByText('10 transactions selected')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Assign category' }))
    expect(assignCategory).toHaveBeenCalledWith([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 7)
    expect(view.getByText('10 transactions selected')).toBeOnTheScreen()
    expect(view.getByRole('alert', { name: /uncertain network result/ })).toBeOnTheScreen()
  })

  it('confirms a large review with its frozen count and sorted id set', async () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({ ...transactionFixture, transactionKey: 20 - index, description: `Review row ${index}`, transactionMerchantKey: undefined }))
    const { view, bulkReview } = await renderLoaded(rows)
    await startSelecting(view, 'Review row 0')
    for (let index = 0; index < 10; index += 1) await fireEvent.press(view.getByRole('checkbox', { name: `Select Review row ${index}` }))
    await fireEvent.press(view.getByRole('button', { name: 'Review selected' }))
    expect(view.getByText('Mark 10 selected transactions as reviewed?')).toBeOnTheScreen()
    expect(bulkReview).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Review row 0' }))
    expect(view.getByText('10 transactions selected')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
    expect(view.queryByText('Mark 10 selected transactions as reviewed?')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Review row 0' }))
    expect(view.getByText('9 transactions selected')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Review row 0' }))
    await fireEvent.press(view.getByRole('button', { name: 'Review selected' }))
    await fireEvent.press(view.getByRole('button', { name: 'Mark as reviewed' }))
    expect(bulkReview).toHaveBeenCalledWith([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
    expect(view.queryByText('10 transactions selected')).not.toBeOnTheScreen()
  })

  it('offers only a hide button for an all-visible selection and only an unhide button for an all-hidden selection', async () => {
    const rows = [transactionFixture, { ...transactionFixture, transactionKey: 42, transactionMerchantKey: { name: 'Hidden shop' }, hidden: true }]
    const { view, setHidden } = await renderLoaded(rows)
    await startSelecting(view)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Corner shop' }))
    expect(view.getByRole('button', { name: 'Hide selected' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Unhide selected' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Hide selected' }))
    expect(setHidden).toHaveBeenCalledWith([41], true)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Hidden shop' }))
    expect(view.getByRole('button', { name: 'Unhide selected' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Hide selected' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Unhide selected' }))
    expect(setHidden).toHaveBeenCalledWith([42], false)
  })

  it('offers neither hide nor unhide button for a mixed visibility selection', async () => {
    const rows = [transactionFixture, { ...transactionFixture, transactionKey: 42, transactionMerchantKey: { name: 'Hidden shop' }, hidden: true }]
    const { view } = await renderLoaded(rows)
    await startSelecting(view)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Corner shop' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Hidden shop' }))
    expect(view.queryByRole('button', { name: 'Hide selected' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Unhide selected' })).not.toBeOnTheScreen()
  })

  it('confirms a large hide with its frozen count and sorted id set', async () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({ ...transactionFixture, transactionKey: 20 - index, description: `Hide row ${index}`, transactionMerchantKey: undefined }))
    const { view, setHidden } = await renderLoaded(rows)
    await startSelecting(view, 'Hide row 0')
    for (let index = 0; index < 10; index += 1) await fireEvent.press(view.getByRole('checkbox', { name: `Select Hide row ${index}` }))
    await fireEvent.press(view.getByRole('button', { name: 'Hide selected' }))
    expect(view.getByText('Hide 10 selected transactions?')).toBeOnTheScreen()
    expect(setHidden).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Hide transactions' }))
    expect(setHidden).toHaveBeenCalledWith([11, 12, 13, 14, 15, 16, 17, 18, 19, 20], true)
  })

  it('marks a hidden row with reduced emphasis and a hidden label, and toggles the show-hidden filter', async () => {
    const { view, changeFilters } = await renderLoaded([{ ...transactionFixture, hidden: true }])
    expect(view.getByText('Hidden')).toBeOnTheScreen()
    await openFilters(view)
    await fireEvent(view.getByRole('switch', { name: 'Show hidden transactions' }), 'valueChange', true)
    expect(changeFilters).toHaveBeenCalledWith({ includeHidden: true })
  })

  it('locks all server, local, paging, refresh, selection, and competing bulk controls while pending', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({ ...transactionFixture, transactionKey: 51 - index, description: `Pending row ${50 - index}`, transactionMerchantKey: undefined }))
    const { view, screen } = await renderLoaded(rows, { limit: 100 }, { perAccount: true, accountName: 'Daily account' })
    await startSelecting(view, 'Pending row 50')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Pending row 50' }))
    await view.rerender(screen(true))
    // The collapsed filters must be open for this to assert they are disabled;
    // a control that is not rendered is not the same as one that is locked.
    await openFilters(view)

    for (const name of ['Back', 'Done', 'Show 1 more', 'Updating…', 'Choose category', 'Clear selection']) {
      expect(view.getByRole('button', { name })).toBeDisabled()
    }
    for (const name of ['Needs review', 'Show hidden transactions']) {
      expect(view.getByRole('switch', { name })).toBeDisabled()
    }
    expect(view.getByRole('checkbox', { name: 'Select Pending row 50' })).toBeDisabled()
    expect(view.getByLabelText('Merchant').props.editable).toBe(false)
  })
  it('keeps rows visible and announces unavailable account and financial context', async () => {
    const unavailable = {
      ...nullishTransactionFixture,
      transactionKey: 88,
      transactionTypeKey: { name: 'credit' },
    }
    const { view } = await renderLoaded([unavailable])
    const row = view.getByRole('button', { name: /Account name unavailable, Amount and currency unavailable, Credit/ })
    expect(row).toBeOnTheScreen()
    expect(view.getByText('Account name unavailable')).toBeOnTheScreen()
    expect(view.getByText('Amount and currency unavailable')).toBeOnTheScreen()
    await fireEvent.press(row)
    expect(view.getAllByText('Amount and currency unavailable')).toHaveLength(3)
    expect(view.getByText('Amount unavailable')).toBeOnTheScreen()
  })
  it('shows the original amount of a row with no exchange rate, marked not converted', async () => {
    const { view } = await renderLoaded([unconvertedTransactionFixture])
    const status = view.getByTestId('transaction-fx-status')
    expect(status).toHaveTextContent('Not converted')
    expect(view.getByRole('button', { name: /^Tokyo kiosk,.*-¥10,000, Debit,.*Not converted\. No exchange rate for JPY yet/ })).toBeOnTheScreen()
  })
  it('marks a row converted at an old rate as estimated, with the rate date', async () => {
    const { view } = await renderLoaded([estimatedTransactionFixture])
    expect(view.getByTestId('transaction-fx-status')).toHaveTextContent(/Estimated.*Rate of Nov 3, 2026/)
    expect(view.getByRole('button', { name: /^Osaka cafe,.*-€60\.00.*Estimated\. Converted at the rate from Nov 3, 2026/ })).toBeOnTheScreen()
  })
  it('marks nothing on a row converted at a current rate', async () => {
    const { view } = await renderLoaded([transactionFixture])
    expect(view.queryByTestId('transaction-fx-status')).not.toBeOnTheScreen()
  })
  it('shows a present amount without inventing a missing currency', async () => {
    const { view } = await renderLoaded([{ ...transactionFixture, transactionKey: 89, appuserCurrencyKey: null }])
    expect(view.getByText(/12\.50 · Currency unavailable/)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: /12\.50 · Currency unavailable, Credit/ })).toBeOnTheScreen()
  })
  it('keeps signed amount, label, and non-color cue consistent when type metadata disagrees', async () => {
    const negativeCredit = { ...transactionFixture, transactionKey: 91, transactionMerchantKey: { name: 'Negative credit metadata' }, appuserSettlementAmount: -25, transactionTypeKey: { name: 'credit' } }
    const positiveDebit = { ...transactionFixture, transactionKey: 92, transactionMerchantKey: { name: 'Positive debit metadata' }, appuserSettlementAmount: 25, transactionTypeKey: { name: 'debit' } }
    const { view } = await renderLoaded([negativeCredit, positiveDebit])
    expect(view.getByRole('button', { name: /Negative credit metadata.*-€25\.00, Debit/ })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: /Positive debit metadata.*\+€25\.00, Credit/ })).toBeOnTheScreen()
  })
  it('sends merchant, account, category and type to the server, so they reach every row', async () => {
    const { view, changeFilters } = await renderLoaded([transactionFixture], {}, {
      accountChoices: [{ id: 7, name: 'Daily account' }, { id: 8, name: 'Savings' }],
      typeChoices: ['card_payment', 'credit'],
    })
    await openFilters(view)
    await fireEvent.changeText(view.getByLabelText('Merchant'), 'book')
    // Sent once typing pauses, not on every key.
    expect(changeFilters).not.toHaveBeenCalled()
    await waitFor(() => expect(changeFilters).toHaveBeenCalledWith({ merchantSearch: 'book' }))
    await expand(view, 'Account')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    expect(changeFilters).toHaveBeenLastCalledWith({ accountIds: [8] })
    // A main category brings its subcategories with it.
    await expand(view, 'Category')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Groceries' }))
    expect(changeFilters).toHaveBeenLastCalledWith({ categoryIds: [7, 8] })
    await fireEvent.press(view.getByRole('checkbox', { name: 'Groceries › Cafes' }))
    expect(changeFilters).toHaveBeenLastCalledWith({ categoryIds: [8] })
    await expand(view, 'Type')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Card payment' }))
    expect(changeFilters).toHaveBeenLastCalledWith({ transactionTypes: ['card_payment'] })
  })
  it('takes several accounts, categories and types, keeping the open list open between choices', async () => {
    const i18n = await initMobileI18n('en')
    const changed = jest.fn()
    function Ledger() {
      const [filters, setFilters] = useState<TransactionFilters>({})
      return (
        <TransactionsScreen
          accountChoices={[{ id: 7, name: 'Daily account' }, { id: 8, name: 'Savings' }, { id: 9, name: null }]}
          categories={loadedCategories}
          filters={filters}
          onBack={jest.fn()}
          onFiltersChange={(next) => { changed(next); setFilters(next) }}
          onMarkReviewed={jest.fn()}
          onRefresh={jest.fn()}
          state={{ status: 'loaded', refreshing: false, transactions: mapTransactions({ transactions: [transactionFixture] }) }}
          typeChoices={['CARD_PAYMENT', 'DEPOSIT', 'FEE']}
        />
      )
    }
    const view = await render(<I18nextProvider i18n={i18n}><Ledger /></I18nextProvider>)
    await openFilters(view)

    await expand(view, 'Account')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Daily account' }))
    expect(view.getByRole('button', { name: 'Account, Daily account' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    expect(changed).toHaveBeenLastCalledWith({ accountIds: [7, 8] })
    expect(view.getByRole('checkbox', { name: 'Savings' })).toBeChecked()

    await expand(view, 'Type')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Card payment' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Fee' }))
    expect(changed).toHaveBeenLastCalledWith({ accountIds: [7, 8], transactionTypes: ['CARD_PAYMENT', 'FEE'] })

    await expand(view, 'Category')
    await fireEvent.press(view.getByRole('checkbox', { name: 'Groceries' }))
    expect(changed).toHaveBeenLastCalledWith({ accountIds: [7, 8], transactionTypes: ['CARD_PAYMENT', 'FEE'], categoryIds: [7, 8] })
    // One name: the subcategories came with it.
    expect(view.getByRole('button', { name: 'Category, Groceries' })).toBeOnTheScreen()

    // "All categories" goes back to no choice; so does taking the last value away.
    await fireEvent.press(view.getByRole('button', { name: 'All categories' }))
    expect(changed).toHaveBeenLastCalledWith({ accountIds: [7, 8], transactionTypes: ['CARD_PAYMENT', 'FEE'], categoryIds: undefined })
    await fireEvent.press(view.getByRole('checkbox', { name: 'Savings' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Daily account' }))
    expect(changed).toHaveBeenLastCalledWith({ accountIds: undefined, transactionTypes: ['CARD_PAYMENT', 'FEE'], categoryIds: undefined })
    expect(view.getByRole('button', { name: 'Account, All accounts' })).toBeOnTheScreen()
  })
  it('replaces the merchant in the field when the search changes from outside', async () => {
    const i18n = await initMobileI18n('en')
    const screen = (filters: TransactionFilters) => <I18nextProvider i18n={i18n}><TransactionsScreen filters={filters} onBack={jest.fn()} onFiltersChange={jest.fn()} onMarkReviewed={jest.fn()} onRefresh={jest.fn()} state={{ status: 'loaded', refreshing: false, transactions: [] }} /></I18nextProvider>
    const view = await render(screen({ merchantSearch: 'book' }))
    await openFilters(view)
    expect(view.getByLabelText('Merchant').props.value).toBe('book')
    await view.rerender(screen({}))
    expect(view.getByLabelText('Merchant').props.value).toBe('')
    await view.rerender(screen({ merchantSearch: 'bakery' }))
    expect(view.getByLabelText('Merchant').props.value).toBe('bakery')
  })
  it('offers every category, account and type, not only those on the loaded rows', async () => {
    const { view } = await renderLoaded([transactionFixture], {}, {
      accountChoices: [{ id: 7, name: 'Daily account' }, { id: 8, name: 'Savings' }],
      typeChoices: ['card_payment', 'credit'],
    })
    await openFilters(view)
    await expand(view, 'Account')
    expect(view.getByRole('checkbox', { name: 'Savings' })).toBeOnTheScreen()
  })
  it('counts the loaded transactions in plain words', async () => {
    const rows = Array.from({ length: 99 }, (_, index) => ({ ...transactionFixture, transactionKey: index + 1, description: `Row ${index}`, transactionMerchantKey: undefined }))
    const { view } = await renderLoaded(rows, { limit: 100 })
    expect(view.getByText('99 transactions')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Load more' })).not.toBeOnTheScreen()
  })
  it('says how many of the matching transactions are showing when the server reports more', async () => {
    // 100 persisted rows plus a synthetic opening balance arrive as 101 from a 100-row request.
    // Web counts the opening balance as a row on the page and in the server's total, so mobile does too.
    const rows = [
      ...Array.from({ length: 100 }, (_, index) => ({ ...transactionFixture, transactionKey: index + 1, description: `Row ${index}`, transactionMerchantKey: undefined })),
      { ...transactionFixture, transactionKey: -1, description: 'Initial balance', transactionMerchantKey: undefined },
    ]
    const { view } = await renderLoaded(rows, { limit: 100 }, { total: 342, hasMore: true })
    expect(view.getByText('Showing 101 of 342')).toBeOnTheScreen()
  })
  it('shows the date range on its control and switches presets from its sheet', async () => {
    const { view, changeFilters } = await renderLoaded([transactionFixture], { limit: 100, fromDate: '2026-09-06T00:00:00.000Z', toDate: '2026-11-05T23:59:59.999Z' })
    expect(view.getByRole('button', { name: /^Date range, Sep \d, 2026 – Nov \d, 2026$/ })).toBeOnTheScreen()
    await openDateRange(view)
    await fireEvent.press(view.getByRole('radio', { name: 'Last 30 days' }))
    expect(changeFilters).toHaveBeenCalledWith(expect.objectContaining({ limit: 100, fromDate: expect.any(String), toDate: expect.any(String) }))
    await openDateRange(view)
    await fireEvent.press(view.getByRole('radio', { name: 'All dates' }))
    expect(changeFilters).toHaveBeenLastCalledWith({ limit: 100 })
  })
  it('keeps the active account, category, type and merchant when switching date presets', async () => {
    const active: TransactionFilters = { accountIds: [7], categoryIds: [8], transactionTypes: ['CARD_PAYMENT'], merchantSearch: 'bakery', limit: 100 }
    const { view, changeFilters } = await renderLoaded([transactionFixture], {
      ...active,
      fromDate: '2026-09-06T00:00:00.000Z',
      toDate: '2026-11-05T23:59:59.999Z',
    })

    await openDateRange(view)
    await fireEvent.press(view.getByRole('radio', { name: 'Last 30 days' }))
    expect(changeFilters).toHaveBeenLastCalledWith({ ...active, ...presetRange(30) })

    await openDateRange(view)
    await fireEvent.press(view.getByRole('radio', { name: 'All dates' }))
    expect(changeFilters).toHaveBeenLastCalledWith(active)
  })

  it('loads the next page on request, every time the server has one', async () => {
    const loadMore = jest.fn()
    const { view, changeFilters } = await renderLoaded([transactionFixture], {}, { hasMore: true, onLoadMore: loadMore, total: 1200 })
    await fireEvent.press(view.getByRole('button', { name: 'Load more' }))
    await fireEvent.press(view.getByRole('button', { name: 'Load more' }))
    expect(loadMore).toHaveBeenCalledTimes(2)
    // Paging is not a change of filters.
    expect(changeFilters).not.toHaveBeenCalled()
  })

  it('offers no more once the server has none', async () => {
    const { view } = await renderLoaded([transactionFixture], {}, { hasMore: false, onLoadMore: jest.fn() })
    expect(view.queryByRole('button', { name: 'Load more' })).not.toBeOnTheScreen()
  })

  describe('custom date range', () => {
    describe.each([
      ['America/New_York', '2026-07-01T04:00:00.000Z', '2026-07-19T03:59:59.999Z'],
      ['Asia/Tokyo', '2026-06-30T15:00:00.000Z', '2026-07-18T14:59:59.999Z'],
    ])('in %s', (zone, fromDate, toDate) => {
      inTimeZone(zone)

      it('applies a valid custom range as the server date filter, from local calendar days', async () => {
        const { view, changeFilters } = await renderLoaded([transactionFixture], { needsReview: true })
        await openDateRange(view)
        await fireEvent.changeText(view.getByLabelText('Custom range from date'), '2026-07-01')
        await fireEvent.changeText(view.getByLabelText('Custom range to date'), '2026-07-18')
        await fireEvent.press(view.getByRole('button', { name: 'Apply date range' }))
        expect(changeFilters).toHaveBeenCalledWith({ needsReview: true, fromDate, toDate })
      })

      it('reopens a custom range on the local days it was picked as', async () => {
        const { view } = await renderLoaded([transactionFixture], { fromDate, toDate })
        await openDateRange(view)
        expect(view.getByLabelText('Custom range from date').props.value).toBe('2026-07-01')
        expect(view.getByLabelText('Custom range to date').props.value).toBe('2026-07-18')
      })
    })

    describe.each(['Pacific/Honolulu', 'UTC', 'Pacific/Tongatapu'])('on a link’s range, counted in Lisbon, in %s', (zone) => {
      inTimeZone(zone)
      const july = { fromDate: '2026-06-30T23:00:00.000Z', toDate: '2026-07-31T22:59:59.999Z', timeZone: 'Europe/Lisbon' }
      const filters = { ...july, needsReview: true }

      it('shows the days it was counted on, and leaves its calendar for a picked range', async () => {
        const { view, changeFilters } = await renderLoaded([transactionFixture], filters)
        await openDateRange(view)
        expect(view.getByLabelText('Custom range from date').props.value).toBe('2026-07-01')
        expect(view.getByLabelText('Custom range to date').props.value).toBe('2026-07-31')
        await fireEvent.press(view.getByRole('button', { name: 'Apply date range' }))
        expect(changeFilters).toHaveBeenLastCalledWith({ needsReview: true, fromDate: new Date(2026, 6, 1).toISOString(), toDate: new Date(2026, 6, 31, 23, 59, 59, 999).toISOString() })
        await openDateRange(view)
        await fireEvent.press(view.getByRole('radio', { name: 'Last 30 days' }))
        expect(changeFilters).toHaveBeenLastCalledWith({ needsReview: true, ...presetRange(30) })
      })
    })

    it('shows a validation error and does not change filters for an invalid range', async () => {
      const { view, changeFilters } = await renderLoaded([transactionFixture])
      await openDateRange(view)
      await fireEvent.changeText(view.getByLabelText('Custom range from date'), '2026-07-18')
      await fireEvent.changeText(view.getByLabelText('Custom range to date'), '2026-07-01')
      await fireEvent.press(view.getByRole('button', { name: 'Apply date range' }))
      expect(view.getByRole('alert', { name: /must not be after/ })).toBeOnTheScreen()
      expect(changeFilters).not.toHaveBeenCalled()
    })
  })

  describe.each(['America/New_York', 'Asia/Tokyo'])('a date-only bank booking, for a viewer in %s', (zone) => {
    inTimeZone(zone)

    it('is listed on its own date and in its own month', async () => {
      const booking = { ...transactionFixture, transactionDate: '2026-08-01T00:00:00.000Z' }
      const { view } = await renderLoaded([booking])
      expect(view.getByTestId('transaction-day', { includeHiddenElements: true })).toHaveTextContent('1Aug')
      expect(view.getByText('August 2026')).toBeOnTheScreen()
      expect(view.getByRole('button', { name: /^Corner shop,.*, Aug 1, 2026$/ })).toBeOnTheScreen()
    })
  })

  describe('a transaction with a real time, in New York', () => {
    inTimeZone('America/New_York')

    it('is listed on its local day', async () => {
      const late = { ...transactionFixture, transactionDate: '2026-08-01T02:30:00.000Z' }
      const { view } = await renderLoaded([late])
      expect(view.getByTestId('transaction-day', { includeHiddenElements: true })).toHaveTextContent('31Jul')
      expect(view.getByText('July 2026')).toBeOnTheScreen()
    })
  })

  describe('tags', () => {
    const trip = { tagKey: 5, name: 'Trip to Porto', color: '#ef4444' }
    const work = { tagKey: 6, name: 'Work', color: '#94a3b8' }
    const tagged = { ...transactionFixture, tags: [trip] }
    const tagProps = (extra: Partial<React.ComponentProps<typeof TransactionsScreen>> = {}) => ({
      tags: { status: 'loaded' as const, tags: [trip, work] },
      onSetTags: jest.fn().mockResolvedValue('success'),
      onCreateTag: jest.fn(),
      ...extra,
    })

    it('shows a row\'s tags as chips in the list and in its details', async () => {
      const { view } = await renderLoaded([tagged], {}, tagProps())
      expect(view.getByLabelText('Tags: Trip to Porto')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getAllByLabelText('Tags: Trip to Porto')).toHaveLength(2)
    })

    it('replaces a transaction\'s tags from its details', async () => {
      const extra = tagProps()
      const { view } = await renderLoaded([tagged], {}, extra)
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      await fireEvent.press(view.getByRole('button', { name: 'Edit tags' }))
      expect(view.getByRole('checkbox', { name: 'Trip to Porto' })).toBeChecked()
      await fireEvent.press(view.getByRole('checkbox', { name: 'Work' }))
      await fireEvent.press(view.getByRole('button', { name: 'Save tags' }))
      expect(extra.onSetTags).toHaveBeenCalledWith(41, [5, 6])
    })

    it('keeps the picker open with the reason when the change is refused', async () => {
      const extra = tagProps({ onSetTags: jest.fn().mockResolvedValue('demo') })
      const { view } = await renderLoaded([tagged], {}, extra)
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Edit tags' }))
      await fireEvent.press(view.getByRole('button', { name: 'Save tags' }))
      expect(await view.findByText(/Demo profiles are read-only/)).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Save tags' })).toBeOnTheScreen()
    })

    it('filters by tag on the server from the filters sheet', async () => {
      const { view, changeFilters } = await renderLoaded([tagged], { fromDate: '2026-07-01T00:00:00.000Z' }, tagProps())
      await openFilters(view)
      await fireEvent.press(view.getByRole('checkbox', { name: 'Filter by Work' }))
      expect(changeFilters).toHaveBeenCalledWith({ fromDate: '2026-07-01T00:00:00.000Z', tagIds: [6] })
    })

    it('counts an active tag filter and clears it with the rest', async () => {
      const { view, changeFilters } = await renderLoaded([tagged], { tagIds: [5] }, tagProps())
      expect(view.getByRole('button', { name: '1 filter' })).toBeOnTheScreen()
      await openFilters(view)
      expect(view.getByRole('checkbox', { name: 'Filter by Trip to Porto' })).toBeChecked()
      await fireEvent.press(view.getByRole('button', { name: 'Clear all' }))
      expect(changeFilters).toHaveBeenCalledWith({ fromDate: undefined, toDate: undefined, limit: undefined })
    })

    it('hides tag controls when the server has no tags to offer', async () => {
      const { view } = await renderLoaded([transactionFixture], {}, { tags: { status: 'error' }, onSetTags: jest.fn(), onCreateTag: jest.fn() })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.queryByRole('button', { name: 'Edit tags' })).not.toBeOnTheScreen()
      await openFilters(view)
      expect(view.queryByRole('checkbox', { name: /Filter by/ })).not.toBeOnTheScreen()
    })
  })

  it.each(['loading', 'error', 'invalid-response', 'not-found', 'invalid-account', 'access-transition'] as const)('handles %s state', async (status) => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><TransactionsScreen state={{ status }} filters={{}} onBack={jest.fn()} onFiltersChange={jest.fn()} onRefresh={jest.fn()} onMarkReviewed={jest.fn()} /></I18nextProvider>)
    if (status === 'access-transition') expect(view.toJSON()).toBeNull()
    else expect(view.toJSON()).not.toBeNull()
  })

  describe('transfers', () => {
    const outgoing = { ...transactionFixture, appuserSettlementAmount: -50, settlementAmount: -50, transactionTypeKey: { name: 'PAYMENT' } }
    const destinations = { accounts: [{ key: 7, name: 'Daily account' }, { key: 8, name: 'Savings pot' }], portfolios: [{ key: 3, name: 'ETFs' }], goals: [] }

    it('offers to add an incoming transaction and waits for the received amount before saving', async () => {
      const setTransfer = jest.fn().mockResolvedValue('success')
      const preview = jest.fn().mockResolvedValue({ kind: 'manual', currency: 'USD', amount: null, differentCurrency: true })
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: setTransfer, onPreviewTransfer: preview, transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as transfer' }))
      await fireEvent.press(view.getByRole('radio', { name: 'Savings pot' }))
      expect(preview).toHaveBeenCalledWith(41, 8)
      expect(setTransfer).not.toHaveBeenCalled()
      expect(view.getByRole('switch', { name: 'Add the incoming transaction' })).toBeChecked()
      expect(view.getByRole('button', { name: 'Continue' })).toBeDisabled()
      await fireEvent.changeText(view.getByLabelText('Amount received (USD)'), '65.25')
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(setTransfer).toHaveBeenCalledWith({ transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'account', key: 8 }, incoming: { amount: 65.25 } })
    })

    it('titles a transfer with no description in the list and its menu', async () => {
      const { view } = await renderLoaded([{ ...transactionFixture, description: null, transactionMerchantKey: null, transactionTypeKey: { name: 'TRANSFER_IN' } }], {}, { onSetTransfer: jest.fn(), transferDestinations: destinations })
      expect(view.getByRole('button', { name: /^Incoming transfer,/ })).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Incoming transfer' }))
      expect(view.getByRole('menuitem', { name: 'Not a transfer' })).toBeOnTheScreen()
    })

    it('offers the incoming side again for a new destination, and keeps the typed amount when the question about the old one is cancelled', async () => {
      const setTransfer = jest.fn().mockResolvedValueOnce('dismissed').mockResolvedValue('success')
      const preview = jest.fn().mockResolvedValue({ kind: 'manual', currency: 'USD', amount: 50, differentCurrency: true })
      const sent = { ...outgoing, transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: { key: 8, name: 'Savings pot', type: 'account' as const } }
      const { view } = await renderLoaded([sent], {}, { onSetTransfer: setTransfer, onPreviewTransfer: preview, transferDestinations: { ...destinations, accounts: [...destinations.accounts, { key: 9, name: 'Holidays' }] } })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Where it went' }))
      await fireEvent.press(view.getByRole('radio', { name: 'Holidays' }))
      expect(preview).toHaveBeenCalledWith(41, 9)
      await fireEvent.changeText(view.getByLabelText('Amount received (USD)'), '65.25')
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      const request = { transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'account', key: 9 }, incoming: { amount: 65.25 } }
      expect(setTransfer.mock.calls).toEqual([[request]])
      expect(view.getByLabelText('Amount received (USD)').props.value).toBe('65.25')
      expect(view.queryByText(/reviewResult|cancelled/)).not.toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(setTransfer.mock.calls).toEqual([[request], [request]])
      expect(view.queryByRole('button', { name: 'Continue' })).not.toBeOnTheScreen()
    })

    it.each(['Not specified', 'Holidays'])('goes back to the destinations when the question is cancelled after choosing %s, which needs no sheet of its own', async (choice) => {
      const sent = { ...outgoing, transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: { key: 8, name: 'Savings pot', type: 'account' as const } }
      const { view } = await renderLoaded([sent], {}, { onSetTransfer: jest.fn().mockResolvedValue('dismissed'), onPreviewTransfer: jest.fn().mockResolvedValue({ kind: 'unavailable' }), transferDestinations: { ...destinations, accounts: [...destinations.accounts, { key: 9, name: 'Holidays' }] } })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Where it went' }))
      await fireEvent.press(view.getByRole('radio', { name: choice }))
      expect(await view.findByRole('radio', { name: 'Savings pot' })).toBeChecked()
    })

    it('opens no sheet when the question about undoing a transfer is cancelled', async () => {
      const { view } = await renderLoaded([{ ...outgoing, transactionTypeKey: { name: 'TRANSFER_OUT' } }], {}, { onSetTransfer: jest.fn().mockResolvedValue('dismissed'), transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Not a transfer' }))
      expect(view.queryByTestId('transfer-destination-sheet')).not.toBeOnTheScreen()
    })

    it('says before saving that a deposit there needs a look, and still marks the transfer', async () => {
      const setTransfer = jest.fn().mockResolvedValue('success')
      const preview = jest.fn().mockResolvedValue({ kind: 'review' })
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: setTransfer, onPreviewTransfer: preview, transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as transfer' }))
      await fireEvent.press(view.getByRole('radio', { name: 'Savings pot' }))
      expect(view.getByText(/Income category.*reimbursement.*add the incoming transaction yourself/)).toBeOnTheScreen()
      expect(view.queryByRole('switch', { name: 'Add the incoming transaction' })).not.toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(setTransfer).toHaveBeenCalledWith({ transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'account', key: 8 } })
    })

    const chooseSavingsPot = async (view: View) => {
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as transfer' }))
      await fireEvent.press(view.getByRole('radio', { name: 'Savings pot' }))
    }

    it.each([
      ['transfer-linked', /already linked to an incoming transaction.*Save without adding one/],
      ['destination-not-manual', /closed or connected to a bank.*Choose another account/],
      ['destination-not-found', /no longer available. Choose another one/],
    ] as const)('says in the sheet why a destination was refused (%s), and keeps the amount typed', async (result, reason) => {
      const setTransfer = jest.fn().mockResolvedValueOnce(result).mockResolvedValueOnce('success')
      const preview = jest.fn().mockResolvedValue({ kind: 'manual', currency: 'USD', amount: null, differentCurrency: true })
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: setTransfer, onPreviewTransfer: preview, transferDestinations: destinations })
      await chooseSavingsPot(view)
      await fireEvent.changeText(view.getByLabelText('Amount received (USD)'), '65.25')
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(within(view.getByTestId('transfer-entry-sheet')).getByText(reason)).toBeOnTheScreen()
      expect(view.getByLabelText('Amount received (USD)')).toHaveDisplayValue('65.25')
      // Saved without the incoming side, as the reason suggests.
      await fireEvent(view.getByRole('switch', { name: 'Add the incoming transaction' }), 'valueChange', false)
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(setTransfer).toHaveBeenLastCalledWith({ transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'account', key: 8 } })
      expect(view.queryByRole('button', { name: 'Continue' })).not.toBeOnTheScreen()
      expect(view.queryByText(reason)).not.toBeOnTheScreen()
    })

    it('closes the sheet with the general message for any other refusal', async () => {
      const preview = jest.fn().mockResolvedValue({ kind: 'manual', currency: 'USD', amount: 50, differentCurrency: false })
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: jest.fn().mockResolvedValue('error'), onPreviewTransfer: preview, transferDestinations: destinations })
      await chooseSavingsPot(view)
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(view.queryByRole('button', { name: 'Continue' })).not.toBeOnTheScreen()
      expect(view.getByText('The selected transactions could not be changed. Try again')).toBeOnTheScreen()
    })

    it.each([
      [new ApiError('http', 404, { serverCode: 'transfer_destination_not_found' }), 'This destination is no longer available. Choose another one.'],
      [new ApiError('http', 500), 'Could not check the destination. Try again.'],
    ])('says why a chosen destination could not be checked (%s)', async (error, message) => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
      const setTransfer = jest.fn()
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: setTransfer, onPreviewTransfer: jest.fn().mockRejectedValue(error), transferDestinations: destinations })
      await chooseSavingsPot(view)
      await waitFor(() => expect(alert).toHaveBeenCalledWith(message))
      expect(setTransfer).not.toHaveBeenCalled()
      alert.mockRestore()
    })

    it('marks money going out as a transfer to the portfolio it was sent to', async () => {
      const setTransfer = jest.fn().mockResolvedValue('success')
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: setTransfer, transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as transfer' }))
      // Its own account is not somewhere it can be sent.
      expect(view.queryByRole('radio', { name: 'Daily account' })).not.toBeOnTheScreen()
      expect(view.getByRole('radio', { name: 'Savings pot' })).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('radio', { name: 'ETFs' }))
      expect(setTransfer).toHaveBeenCalledWith({ transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'portfolio', key: 3 } })
    })

    it('closes the picker when a destination is refused, and says why on the row it covered', async () => {
      const { view } = await renderLoaded([outgoing], {}, { onSetTransfer: jest.fn().mockResolvedValue('demo'), transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as transfer' }))
      expect(view.getByTestId('transfer-destination-sheet')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('radio', { name: 'ETFs' }))
      expect(await view.findByText(/Demo profiles are read-only/)).toBeOnTheScreen()
      expect(view.queryByTestId('transfer-destination-sheet')).not.toBeOnTheScreen()
    })

    it('marks money coming in as a transfer straight away, and undoes a transfer back to its direction', async () => {
      const setTransfer = jest.fn().mockResolvedValue('success')
      const incomingTransfer = { ...transactionFixture, transactionTypeKey: { name: 'TRANSFER_IN' } }
      const { view } = await renderLoaded([{ ...transactionFixture, transactionTypeKey: { name: 'DEPOSIT' } }], {}, { onSetTransfer: setTransfer, transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Mark as transfer' }))
      expect(setTransfer).toHaveBeenCalledWith({ transactionId: 41, direction: 'credit', transfer: true })

      const second = await renderLoaded([incomingTransfer], {}, { onSetTransfer: setTransfer, transferDestinations: destinations })
      await fireEvent.press(second.view.getByRole('button', { name: 'Actions for Corner shop' }))
      expect(second.view.queryByRole('menuitem', { name: 'Where it went' })).not.toBeOnTheScreen()
      await fireEvent.press(second.view.getByRole('menuitem', { name: 'Not a transfer' }))
      expect(setTransfer).toHaveBeenLastCalledWith({ transactionId: 41, direction: 'credit', transfer: false })
    })

    it('shows where a transfer went in its details', async () => {
      const marked = { ...outgoing, transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: { type: 'goal' as const, key: 2, name: 'Holiday' } }
      const { view } = await renderLoaded([marked], {}, { onSetTransfer: jest.fn(), transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByText('To Holiday')).toBeOnTheScreen()
    })

    it('names a transfer to an account with no name as an unnamed account', async () => {
      const marked = { ...outgoing, transactionTypeKey: { name: 'TRANSFER_OUT' }, transferDestination: { type: 'account' as const, key: 8, name: '' } }
      const { view } = await renderLoaded([marked], {}, { onSetTransfer: jest.fn(), transferDestinations: destinations })
      await fireEvent.press(view.getByRole('button', { name: row('Corner shop') }))
      expect(view.getByText('To Unnamed account')).toBeOnTheScreen()
    })
  })
})

describe('TransactionsScreen bulk tag and delete', () => {
  const tags = { status: 'loaded' as const, tags: [{ tagKey: 5, name: 'Trip', color: '#ff8800' }, { tagKey: 6, name: 'Work', color: '#0088ff' }] }
  const shop = (transactionKey: number, name: string, extra: Partial<typeof transactionFixture> = {}) => ({ ...transactionFixture, transactionKey, transactionMerchantKey: { name }, ...extra })

  it('adds a tag to the selected rows', async () => {
    const onBulkTag = jest.fn().mockResolvedValue('success')
    const { view } = await renderLoaded([shop(41, 'Corner shop'), shop(42, 'Bakery')], {}, { tags, onBulkTag })
    await startSelecting(view)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Corner shop' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Bakery' }))
    await fireEvent.press(view.getByRole('button', { name: 'Tag' }))
    await fireEvent.press(view.getAllByRole('menuitem', { name: 'Work' })[0]!)
    expect(onBulkTag).toHaveBeenCalledWith([41, 42], 6, 'add')
  })

  it('confirms a delete with its count and says the bank rows are skipped, then offers to hide them', async () => {
    const onBulkDelete = jest.fn().mockResolvedValue({ result: 'success', deletedCount: 1, skippedIds: [42] })
    const { view, setHidden } = await renderLoaded([shop(41, 'Corner shop'), shop(42, 'Bank shop', { bankSynced: true })], {}, { onBulkDelete })
    await startSelecting(view)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Corner shop' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Bank shop' }))
    await fireEvent.press(view.getByRole('button', { name: 'Delete' }))
    expect(view.getByText('Delete 1 transaction?')).toBeOnTheScreen()
    expect(view.getByText(/1 of them came from your bank and will be skipped/)).toBeOnTheScreen()
    expect(onBulkDelete).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Delete 1 transaction' }))
    expect(onBulkDelete).toHaveBeenCalledWith([41, 42])
    expect(view.getByText('1 transaction deleted.')).toBeOnTheScreen()
    expect(view.getByText(/1 bank transaction was not deleted/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Hide them' }))
    expect(setHidden).toHaveBeenCalledWith([42], true)
  })

  it('offers only hiding when every selected row came from the bank', async () => {
    const onBulkDelete = jest.fn()
    const { view, setHidden } = await renderLoaded([shop(41, 'Corner shop', { bankSynced: true })], {}, { onBulkDelete })
    await startSelecting(view)
    await fireEvent.press(view.getByRole('checkbox', { name: 'Select Corner shop' }))
    await fireEvent.press(view.getByRole('button', { name: 'Delete' }))
    expect(view.getByText('This transaction came from your bank')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /^Delete \d/ })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Hide it instead' }))
    expect(setHidden).toHaveBeenCalledWith([41], true)
    expect(onBulkDelete).not.toHaveBeenCalled()
  })

  it('offers every matching row once every loaded row is selected, and acts on all of them', async () => {
    const onBulkDelete = jest.fn().mockResolvedValue({ result: 'success', deletedCount: 240, skippedIds: [] })
    const { view, setHidden } = await renderLoaded([shop(41, 'Corner shop'), shop(42, 'Bakery')], {}, { total: 240, hasMore: true, onBulkDelete })
    await startSelecting(view)
    expect(view.queryByRole('button', { name: 'Select all 240 matching transactions' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Select all 2 loaded transactions' }))
    await fireEvent.press(view.getByRole('button', { name: 'Select all 240 matching transactions' }))
    expect(view.getByText('All 240 matching transactions are selected')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Hide selected' }))
    expect(view.getByText('Hide 240 selected transactions?')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Hide transactions' }))
    expect(setHidden).toHaveBeenCalledWith('matching', true)
  })

  it('offers every matching row under a merchant search, which the server applies', async () => {
    const { view } = await renderLoaded([shop(41, 'Bakery'), shop(42, 'Bakery Two')], { merchantSearch: 'bakery' }, { total: 240, hasMore: true, onBulkDelete: jest.fn() })
    await startSelecting(view, 'Bakery')
    await fireEvent.press(view.getByRole('button', { name: 'Select all 2 loaded transactions' }))
    expect(view.getByRole('button', { name: 'Select all 240 matching transactions' })).toBeOnTheScreen()
  })

  it('deletes one row from its menu, and explains a bank row instead of deleting it', async () => {
    const onDeleteOne = jest.fn().mockResolvedValue('success')
    const { view } = await renderLoaded([shop(41, 'Corner shop'), shop(42, 'Bank shop', { bankSynced: true })], {}, { onDeleteOne })
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Corner shop' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Delete' }))
    expect(view.getByText('Delete 1 transaction?')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Delete 1 transaction' }))
    expect(onDeleteOne).toHaveBeenCalledWith(41)

    await fireEvent.press(view.getByRole('button', { name: 'Actions for Bank shop' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Delete' }))
    expect(view.getByText('This transaction came from your bank')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Delete 1 transaction' })).not.toBeOnTheScreen()
  })
})

it('reviews one missing category, keeps a failed draft, and only counts a successful confirmation', async () => {
  const capture = jest.spyOn(analytics, 'captureAnalyticsEvent').mockImplementation(() => undefined)
  const expense = { ...transactionFixture, appuserTransactionCategories: [], settlementAmount: -12, appuserSettlementAmount: -12 }
  const { view, assignCategory, changeFilters } = await renderLoaded([expense], { uncategorized: true, direction: 'out' })
  const pick = async () => {
    await fireEvent.press(view.getByRole('button', { name: 'Choose a category for Corner shop' }))
    await choose(view, 'Category', 'Cafes')
    expect(view.getByText(/Assign Cafes to Corner shop/)).toBeOnTheScreen()
  }
  await pick()
  await fireEvent.press(view.getAllByRole('button', { name: 'Cancel' })[0])
  expect(assignCategory).not.toHaveBeenCalled()
  await pick()
  assignCategory.mockResolvedValueOnce('network')
  await fireEvent.press(view.getByRole('button', { name: 'Assign category' }))
  expect(view.getByRole('alert')).toBeOnTheScreen()
  expect(capture).not.toHaveBeenCalled()
  await fireEvent.press(view.getByRole('button', { name: 'Assign category' }))
  expect(assignCategory).toHaveBeenLastCalledWith([41], 8)
  expect(capture).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'completed', nudge: 'first_spending' })
  await fireEvent.press(view.getByRole('button', { name: 'Show all transactions' }))
  expect(changeFilters.mock.calls[0][0].uncategorized).toBeUndefined()
  capture.mockRestore()
})
