import { useEffect, useSyncExternalStore } from 'react'

/**
 * How many sheets and menus are open over the app, for what must not appear on top of one (the
 * rating prompt). A React Native `Modal` tells nobody that it is open, so the shared ones say so.
 */
let open = 0
const listeners = new Set<() => void>()

function change(by: 1 | -1): void {
  open += by
  for (const listener of listeners) listener()
}

/** Called by a modal, sheet or menu with whether it shows. */
export function useReportOverlay(visible: boolean): void {
  useEffect(() => {
    if (!visible) return
    change(1)
    return () => change(-1)
  }, [visible])
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const isOpen = () => open > 0

export function useOverlayOpen(): boolean {
  return useSyncExternalStore(subscribe, isOpen, isOpen)
}
