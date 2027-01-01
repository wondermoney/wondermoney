import { useState } from 'react'

import { mayHaveBeenSaved } from './errors'

/**
 * `needed`: a save that adds something was sent and never answered, so it may be there already.
 * `checking` and `failed` belong to reading it back; `found` and `missing` are what that read said.
 */
export type SaveCheckStatus = 'none' | 'needed' | 'checking' | 'failed' | 'found' | 'missing'

export type SaveCheck = Readonly<{
  status: SaveCheckStatus
  /** The form can't be saved again until what it may have added has been read. */
  blocksSave: boolean
  check: () => Promise<void>
  /**
   * Runs a save that adds something. Without an answer the error is passed on and a check is
   * needed: `isSaved` then reads from the server whether what this save sent is there.
   */
  watch: <Value>(save: () => Promise<Value>, isSaved: () => Promise<boolean>) => Promise<Value>
}>

/** A save was sent that arrived or may have: nobody knows yet, or the check found it. */
export const maybeSaved = (check: Pick<SaveCheck, 'status'> | undefined) => check !== undefined && check.status !== 'none' && check.status !== 'missing'

type State = Readonly<{ status: SaveCheckStatus; isSaved?: () => Promise<boolean> }>

const NONE: State = { status: 'none' }

/**
 * Keeps a form from adding the same thing twice. The API has no way to tell a repeated save from a
 * second one, so after a save without an answer the person checks first and sees what the check
 * found; only then can the form be saved again. A change that is safe to repeat needs none of this.
 */
export function useSaveCheck(): SaveCheck {
  const [state, setState] = useState<State>(NONE)
  const { isSaved, status } = state
  return {
    status,
    blocksSave: status === 'needed' || status === 'checking' || status === 'failed',
    check: async () => {
      if (!isSaved || status === 'checking') return
      setState({ status: 'checking', isSaved })
      try {
        setState({ status: await isSaved() ? 'found' : 'missing', isSaved })
      } catch {
        setState({ status: 'failed', isSaved })
      }
    },
    watch: async (save, isSavedNow) => {
      setState(NONE)
      try {
        return await save()
      } catch (error: unknown) {
        if (mayHaveBeenSaved(error)) setState({ status: 'needed', isSaved: isSavedNow })
        throw error
      }
    },
  }
}
