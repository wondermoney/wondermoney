import { useIsFocused, usePreventRemove } from 'expo-router'
import type { TFunction } from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, BackHandler } from 'react-native'

/** Asks before something that cannot be undone. Dismissing the alert counts as Cancel. */
export const confirmAlert = ({ title, message, cancel, proceed }: Readonly<{ title: string; message: string; cancel: string; proceed: string }>) => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [
    { text: cancel, style: 'cancel', onPress: () => resolve(false) },
    { text: proceed, style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) })
})

/** Whose words to ask with: a form without its own shares `newForm`. */
export type DiscardCopy = 'newForm' | 'accountEdit' | 'budgetEdit' | 'categoryManage' | 'categoryManage.unanswered' | 'goalDetail.editor' | 'loanEdit'

/** "Discard unsaved changes?" True when the person chose to discard them. */
export const confirmDiscard = (t: TFunction, copy: DiscardCopy) => confirmAlert({
  title: t(`${copy}.discardTitle`),
  message: t(`${copy}.discardMessage`),
  cancel: t('common.cancel'),
  proceed: t(`${copy}.discard`),
})

/** Asks one question at a time, however often the person tries to leave. */
function useAskToDiscard(copy: DiscardCopy) {
  const { t } = useTranslation()
  const asking = useRef(false)
  return async () => {
    if (asking.current) return false
    asking.current = true
    const discard = await confirmDiscard(t, copy)
    asking.current = false
    return discard
  }
}

/**
 * Keeps what was typed in a form from being thrown away. Every way out asks first once the form
 * has changed: its own close button through `leave`, and Back, the back gesture and any other
 * navigation through the router. While `busy` (a save is running) nothing leaves and nothing asks.
 * After a save, `release` lets the route go on to the next screen without asking.
 */
export function useDiscardGuard({ busy, copy = 'newForm' }: Readonly<{ busy: boolean; copy?: DiscardCopy }>) {
  const [dirty, setDirty] = useState(false)
  const [released, setReleased] = useState(false)
  const ask = useAskToDiscard(copy)

  const disablePrevention = usePreventRemove(!released && (busy || dirty), ({ repeat }) => {
    if (busy) return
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

type Discardable = Readonly<{ dirty: boolean; busy?: boolean; copy?: DiscardCopy }>

/** The same question before something on the page takes the form's place, such as another form. */
export function useDiscardBefore({ dirty, busy = false, copy = 'newForm' }: Discardable) {
  const ask = useAskToDiscard(copy)
  return async (proceed: () => void) => {
    if (busy) return
    if (!dirty || await ask()) proceed()
  }
}

/**
 * The same question for a form in a sheet or a full-screen window, which the router knows nothing
 * of. Give what it returns to every way out: the close button, `Sheet`'s or `Modal`'s own close
 * (the area around a sheet and Android Back) and a Cancel button. While `busy` nothing closes.
 * After a save, call `onClose` itself.
 */
export function useDiscardOnClose({ onClose, ...form }: Discardable & Readonly<{ onClose: () => void }>) {
  const discardBefore = useDiscardBefore(form)
  return () => discardBefore(onClose)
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

/**
 * Whether these values differ from what a save that may have arrived sent. Until there is such a
 * save everything typed is still to be lost. The fields can't change while a save runs, so what
 * they hold when it may have arrived is what it sent.
 */
export function useChangedSinceSent(values: readonly (string | number | boolean | null)[], mayBeSaved: boolean) {
  const [sent, setSent] = useState<typeof values | null>(null)
  if (mayBeSaved !== (sent !== null)) setSent(mayBeSaved ? values : null)
  return !mayBeSaved || (sent !== null && values.some((value, index) => value !== sent[index]))
}

/** Android Back on a page with a way out of its own. A page under another one leaves it to that one. */
export function useAndroidBack(onBack: () => void) {
  const focused = useIsFocused()
  useEffect(() => {
    if (!focused) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack()
      return true
    })
    return () => subscription.remove()
  })
}
