import { useEffect, useRef, useState } from 'react'

import { currentOpening, isStillOpen, type Opening } from '@/components/ui/open-overlays'

import { mayHaveBeenSaved } from './errors'
import { type LostSave, lostSaveOf } from './keyed-write'

/**
 * `needed`: a save that adds something was sent and never answered, so it may be there already.
 * `checking` and `failed` belong to reading it back; `found` and `missing` are what that read said.
 */
export type SaveCheckStatus = 'none' | 'needed' | 'checking' | 'failed' | 'found' | 'missing'

export type SaveCheck = Readonly<{
  status: SaveCheckStatus
  /** The form can't be saved again until what it may have added has been read. */
  blocksSave: boolean
  /**
   * What the form holds now is certainly not saved: the check is about an earlier save, from before
   * it was changed or from before the form was opened again. Closing it would lose what was typed.
   */
  isUnsaved?: boolean
  check: () => Promise<void>
  /**
   * Runs a save that adds something. Without an answer the error is passed on and a check is
   * needed: `isSaved` then reads from the server whether what this save sent is there.
   */
  watch: <Value>(save: () => Promise<Value>, isSaved: () => Promise<boolean>) => Promise<Value>
}>

/** What the form holds was sent, and arrived or may have: nobody knows yet, or the check found it. */
export const maybeSaved = (check: Pick<SaveCheck, 'isUnsaved' | 'status'> | undefined) => check !== undefined && !check.isUnsaved && check.status !== 'none' && check.status !== 'missing'

type State = Readonly<{ status: SaveCheckStatus; isSaved?: () => Promise<boolean>; isUnsaved?: boolean }>

const NONE: State = { status: 'none' }

/**
 * Keeps a form from adding the same thing twice. After a save without an answer the person checks
 * first and sees what the check found; only then can the form be saved again. A server older than the
 * request key has no other way to tell a repeated save from a second one. A change that is safe to
 * repeat needs none of this.
 *
 * It also says what becomes of the save's key (`useKeyedWrite`). Not found, the save is sent again
 * with the same key, so one that arrives late is still made once. Found, the next save is a second
 * entry, as the notice says, and gets a key of its own. So does one from a form that was closed: the
 * key ends with this hook, or with the sheet it was sent from where the form stays mounted under it.
 */
export function useSaveCheck(): SaveCheck {
  const [state, setState] = useState<State>(NONE)
  const { isSaved, isUnsaved, status } = state
  const lost = useRef<Readonly<{ save: LostSave; opening?: Opening }> | null>(null)
  const isMounted = useRef(true)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      lost.current?.save.end()
      lost.current = null
    }
  }, [])
  return {
    status,
    ...(isUnsaved ? { isUnsaved } : {}),
    blocksSave: status === 'needed' || status === 'checking' || status === 'failed',
    check: async () => {
      if (!isSaved || status === 'checking') return
      setState({ ...state, status: 'checking' })
      try {
        const found = await isSaved()
        lost.current?.save.checked(found)
        // Read with what the form holds now, so the answer is about that.
        setState({ status: found ? 'found' : 'missing', isSaved })
      } catch {
        setState({ ...state, status: 'failed' })
      }
    },
    watch: async (save, isSavedNow) => {
      setState(NONE)
      const opening = currentOpening()
      if (lost.current?.opening && !isStillOpen(lost.current.opening)) {
        lost.current.save.end()
        lost.current = null
      }
      try {
        const saved = await save()
        lost.current = null
        return saved
      } catch (error: unknown) {
        const unanswered = lostSaveOf(error)
        if (unanswered) {
          unanswered.hold()
          lost.current = { save: unanswered, opening }
          if (!isMounted.current) unanswered.end()
        }
        if (mayHaveBeenSaved(error)) setState({ status: unanswered?.hasArrived ? 'found' : 'needed', isSaved: isSavedNow, isUnsaved: unanswered?.isUnsaved })
        throw error
      }
    },
  }
}
