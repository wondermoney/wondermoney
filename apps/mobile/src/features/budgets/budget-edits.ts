import { createContext, useCallback, useContext, useId, useRef } from 'react'

import { useReportDirty } from '@/lib/navigation/discard-guard'

const ReportContext = createContext<(editor: string, dirty: boolean) => void>(() => undefined)

export const BudgetEditsProvider = ReportContext.Provider

/** What the provider takes on the month page: each group can have a category open, and the page has changes while any of them does. */
export function useBudgetEdits(onDirtyChange: (dirty: boolean) => void) {
  const changed = useRef(new Set<string>())
  return useCallback((editor: string, dirty: boolean) => {
    if (dirty) changed.current.add(editor)
    else changed.current.delete(editor)
    onDirtyChange(changed.current.size > 0)
  }, [onDirtyChange])
}

/** Tells the month page whether this editor has changes. */
export function useReportBudgetEdit(dirty: boolean) {
  const editor = useId()
  const report = useContext(ReportContext)
  useReportDirty(dirty, useCallback((value: boolean) => report(editor, value), [editor, report]))
}
