import { usePreventRemove } from 'expo-router'
import type { TFunction } from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'

/** Asks before something that cannot be undone. Dismissing the alert counts as Cancel. */
export const confirmAlert = ({ title, message, cancel, proceed }: Readonly<{ title: string; message: string; cancel: string; proceed: string }>) => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [
    { text: cancel, style: 'cancel', onPress: () => resolve(false) },
    { text: proceed, style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) })
})

/** Whose words to ask with: every form that creates something shares `newForm`. */
export type DiscardCopy = 'newForm' | 'accountEdit' | 'budgetEdit' | 'categoryManage' | 'goalDetail.editor' | 'loanEdit'

/** "Discard unsaved changes?" True when the person chose to discard them. */
export const confirmDiscard = (t: TFunction, copy: DiscardCopy) => confirmAlert({
  title: t(`${copy}.discardTitle`),
  message: t(`${copy}.discardMessage`),
  cancel: t('common.cancel'),
  proceed: t(`${copy}.discard`),
})

/**
 * Keeps what was typed in a form from being thrown away. Every way out asks first once the form
 * has changed: its own close button through `leave`, and Back, the back gesture and any other
 * navigation through the router. While `busy` (a save is running) nothing leaves and nothing asks.
 * After a save, `release` lets the route go on to the next screen without asking.
 */
export function useDiscardGuard({ busy, copy = 'newForm' }: Readonly<{ busy: boolean; copy?: DiscardCopy }>) {
  const { t } = useTranslation()
  const [dirty, setDirty] = useState(false)
  const [released, setReleased] = useState(false)
  const asking = useRef(false)

  const ask = async () => {
    if (busy || asking.current) return false
    asking.current = true
    const discard = await confirmDiscard(t, copy)
    asking.current = false
    return discard
  }

  const disablePrevention = usePreventRemove(!released && (busy || dirty), ({ repeat }) => {
    void ask().then((discard) => {
      if (!discard) return
      setReleased(true)
      repeat()
    })
  })
  const release = () => { setReleased(true); disablePrevention() }
  const leave = async (depart: () => void) => {
    if (busy) return
    if (dirty && !released && !await ask()) return
    release()
    depart()
  }

  return { leave, release, setDirty }
}

/** Tells the route whether the form on screen has changes; a form that goes away has none. */
export function useReportDirty(dirty: boolean, onDirtyChange: ((dirty: boolean) => void) | undefined) {
  useEffect(() => {
    onDirtyChange?.(dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, onDirtyChange])
}

/** Whether any of these values differs from the one the form opened with. */
export function useChangedSinceOpening(values: readonly (string | number | boolean | null)[]) {
  const [opening] = useState(values)
  return values.some((value, index) => value !== opening[index])
}
