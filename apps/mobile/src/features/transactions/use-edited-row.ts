import { useCallback, useState } from 'react'

import type { TransactionViewModel } from './transactions-view-model'

type EditDraft = Readonly<{ amount: string; description: string; date: string | null }>

/** The one transaction being edited in the list, with what was typed. */
export type EditedRow = ReturnType<typeof useEditedRow>

/**
 * Holds the edit apart from the list, which is read again after every change, sync and refresh and
 * may come back without the transaction. With unsaved changes the edit stays, over other filters
 * too, until `close`; without any it goes with its list. `listKey` names the rows asked for, and
 * `rows` is null while they are not there.
 */
export function useEditedRow(rows: readonly TransactionViewModel[] | null, listKey: string) {
  const [edit, setEdit] = useState<Readonly<{ row: TransactionViewModel; opened: EditDraft; draft: EditDraft }> | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [shownList, setShownList] = useState(listKey)
  const dirty = edit !== null && (edit.draft.amount !== edit.opened.amount || edit.draft.description !== edit.opened.description || edit.draft.date !== edit.opened.date)
  const listed = edit === null ? undefined : rows?.find((row) => row.id === edit.row.id)
  if (shownList !== listKey) {
    setShownList(listKey)
    if (!dirty) setEdit(null)
  } else if (edit && listed && listed !== edit.row) setEdit({ ...edit, row: listed })

  const start = useCallback((row: TransactionViewModel, opened: EditDraft) => setEdit({ row, opened, draft: opened }), [])
  const change = useCallback((typed: Partial<EditDraft>) => setEdit((current) => current && { ...current, draft: { ...current.draft, ...typed } }), [])
  const close = useCallback(() => setEdit(null), [])
  return {
    id: edit?.row.id ?? null,
    row: edit?.row ?? null,
    draft: edit?.draft ?? { amount: '', description: '', date: null },
    dirty,
    /** The transaction as last seen, when it has unsaved changes and the rows do not have it. */
    kept: edit && dirty && !listed ? edit.row : null,
    submitting,
    setSubmitting,
    start,
    change,
    close,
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
