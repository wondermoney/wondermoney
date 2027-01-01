import { useCallback, useState } from 'react'

import { formatNumberInput, parseAmountInput } from '@/lib/formatters/decimal-input'

import { bankDayOf, editableDayOf } from './own-date'
import { signedAmountEdit } from './transactions-contract'
import type { TransactionViewModel } from './transactions-view-model'

type EditDraft = Readonly<{ amount: string; description: string; date: string | null }>
type Field = keyof EditDraft

const FIELDS: readonly Field[] = ['amount', 'description', 'date']
/** What of a transaction each field is about: these belong together. */
const FIELD_KEYS = {
  amount: ['settlementAmount', 'settlementCurrency', 'storedAmount', 'uneditedAmount', 'chargedCurrency', 'balanceCurrency'],
  description: ['description'],
  date: ['date', 'bankTransactionDate', 'dateEditable', 'ownDateEditable'],
} as const satisfies Record<Field, readonly (keyof TransactionViewModel)[]>

type Edit = Readonly<{
  /** As last seen, for the row around the editor. */
  row: TransactionViewModel
  /** As the fields are about it: as last seen for one nobody typed in, and as it was then for one that was. */
  openedRow: TransactionViewModel
  /** What the fields of `openedRow` show untouched. */
  opened: EditDraft
  draft: EditDraft
  /** Saves that ended without an answer. Each may have arrived. */
  unanswered: readonly EditDraft[]
}>

const openingDraft = (row: TransactionViewModel, locale: string): EditDraft => ({
  amount: row.settlementAmount !== null && row.chargedCurrency === null ? formatNumberInput(row.settlementAmount, locale) : '',
  description: row.description ?? '',
  date: editableDayOf(row),
})

/** What the server may hold, as far as the editor knows. */
const knownDrafts = ({ opened, unanswered }: Edit) => [opened, ...unanswered]
const isTouched = (edit: Edit, field: Field) => knownDrafts(edit).some((known) => known[field] !== edit.draft[field])

/** The edit over the transaction as the list has it now: only the fields somebody typed in stay as they are. */
function follow(edit: Edit, row: TransactionViewModel, locale: string): Edit {
  const touched = FIELDS.filter((field) => isTouched(edit, field))
  const openedRow = { ...row, ...Object.fromEntries(touched.flatMap((field) => FIELD_KEYS[field].map((key) => [key, edit.openedRow[key]]))) }
  const shown = openingDraft(openedRow, locale)
  const over = (draft: EditDraft): EditDraft => ({ ...shown, ...Object.fromEntries(touched.map((field) => [field, draft[field]])) })
  return { row, openedRow, opened: over(edit.opened), draft: over(edit.draft), unanswered: edit.unanswered.map(over) }
}

/** The one transaction being edited in the list, with what was typed. */
export type EditedRow = ReturnType<typeof useEditedRow>

/**
 * Holds the edit apart from the list, which is read again after every change, sync and refresh and
 * may come back without the transaction. With unsaved changes the edit stays, over other filters
 * too, until `close`; without any it goes with its list, and it always goes with the household it
 * belongs to. `listKey` names the rows asked for, and `rows` is null while they are not there.
 */
export function useEditedRow(rows: readonly TransactionViewModel[] | null, listKey: string, { household, locale }: Readonly<{ household: number; locale: string }>) {
  const [edit, setEdit] = useState<Edit | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [shown, setShown] = useState({ household, listKey })
  const dirty = edit !== null && FIELDS.some((field) => isTouched(edit, field))
  const listed = edit === null ? undefined : rows?.find((row) => row.id === edit.row.id)
  if (shown.listKey !== listKey || shown.household !== household) {
    setShown({ household, listKey })
    if (!dirty || shown.household !== household) setEdit(null)
  } else if (edit && listed && listed !== edit.row) setEdit(follow(edit, listed, locale))

  const start = useCallback((row: TransactionViewModel) => {
    const opened = openingDraft(row, locale)
    setEdit({ row, openedRow: row, opened, draft: opened, unanswered: [] })
  }, [locale])
  const change = useCallback((typed: Partial<EditDraft>) => setEdit((current) => current && { ...current, draft: { ...current.draft, ...typed } }), [])
  const lost = useCallback(() => setEdit((current) => current && { ...current, unanswered: [...current.unanswered, current.draft] }), [])
  const close = useCallback(() => setEdit(null), [])
  return {
    id: edit?.row.id ?? null,
    openedRow: edit?.openedRow ?? null,
    draft: edit?.draft ?? { amount: '', description: '', date: null },
    dirty,
    /** The transaction as last seen, when it has unsaved changes and the rows do not have it. */
    kept: edit && dirty && !listed ? edit.row : null,
    submitting,
    setSubmitting,
    start,
    change,
    /** What has to be sent to save the draft. */
    changes: edit && editChanges(edit, locale),
    /** The save of this draft ended without an answer. */
    lost,
    close,
  }
}

/** The currency an edited amount is typed in: the account's when it asks what the account was charged. */
export const editedCurrency = (row: TransactionViewModel) => row.chargedCurrency ?? row.settlementCurrency

/** What a draft saves, in the API's terms. `amount` is null while there is none to save. */
function draftValues(row: TransactionViewModel, draft: EditDraft, locale: string) {
  // Read in the app's language ("-1.234,56" in pt and es) and sent as a dot decimal.
  const wire = parseAmountInput(draft.amount, locale, editedCurrency(row))
  const typed = wire === null ? null : Number(wire)
  // The editor shows the size alone, so the size the row has keeps the sign it has. Any other takes the
  // direction from before any edit, as does what the account was charged.
  const shown = row.chargedCurrency === null && typed === row.settlementAmount
  const amount = wire === null || (row.chargedCurrency !== null && typed === 0) ? null : signedAmountEdit(wire, shown ? row.storedAmount : row.uneditedAmount)
  return {
    amount,
    size: amount === null ? null : Number(amount),
    description: draft.description.trim(),
    // The bank's own day is no date of the person's: the row follows the bank again.
    date: draft.date === bankDayOf(row) ? null : draft.date,
  }
}

/**
 * Only what the person changed is sent: a save puts back nothing that someone else changed since. That
 * is what differs from the transaction as opened or, after a save without an answer, from what the
 * server took if it did arrive. So the same draft is the same request again, and a field put back after
 * such a save is sent. An amount goes with the currency it was typed in.
 */
function editChanges(edit: Edit, locale: string) {
  const row = edit.openedRow
  const next = draftValues(row, edit.draft, locale)
  const known = knownDrafts(edit).map((state) => draftValues(row, state, locale))
  const changed = (field: 'size' | 'description' | 'date') => known.some((state) => state[field] !== next[field])
  const amount = next.amount !== null && changed('size') ? next.amount : undefined
  return {
    amount,
    currency: amount === undefined || row.settlementCurrency === row.balanceCurrency ? undefined : editedCurrency(row) ?? undefined,
    description: changed('description') ? next.description : undefined,
    date: changed('date') ? next.date : undefined,
  }
}

/**
 * The rows to draw, with the kept one where the server's order (newest first, then by key) puts it.
 * It is in none of the counts, and not among the rows that can be selected.
 */
export function withKeptRow(rows: readonly TransactionViewModel[], kept: TransactionViewModel | null): readonly TransactionViewModel[] {
  if (!kept) return rows
  const at = rows.findIndex((row) => {
    const apart = Date.parse(kept.date) - Date.parse(row.date)
    return apart > 0 || (apart === 0 && kept.id > row.id)
  })
  return at === -1 ? [...rows, lastSeen(kept)] : [...rows.slice(0, at), lastSeen(kept), ...rows.slice(at)]
}

/** Without what a change may have taken it out of the list for: a tag it no longer has would be shown as its own. */
const lastSeen = (row: TransactionViewModel): TransactionViewModel => ({
  ...row, attribution: null, balance: null, bankWait: undefined, category: null, convertedBalance: null, hidden: false, isSplit: false, matchSuggestion: null, reimbursements: [], reviewed: true, splits: [], tags: [],
})
