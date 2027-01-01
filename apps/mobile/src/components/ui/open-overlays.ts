import { useEffect, useSyncExternalStore } from 'react'

/**
 * Which sheets and menus are open over the app, for what must not appear on top of one (the rating
 * prompt) and for what ends with one opening of a form (`useSaveCheck`). A React Native `Modal`
 * tells nobody that it is open, so the shared ones say so.
 */
const openings: Opening[] = []
const listeners = new Set<() => void>()

/** One time a sheet or menu is open: from when it opens until it starts to close. */
export type Opening = object

/** The sheet on top, where the person is; undefined when none is open. */
export const currentOpening = (): Opening | undefined => openings.at(-1)

export const isStillOpen = (opening: Opening): boolean => openings.includes(opening)

const tell = () => { for (const listener of listeners) listener() }

/** Called by a modal, sheet or menu with whether it shows. */
export function useReportOverlay(visible: boolean): void {
  useEffect(() => {
    if (!visible) return
    const opening: Opening = {}
    openings.push(opening)
    tell()
    return () => {
      openings.splice(openings.indexOf(opening), 1)
      tell()
    }
  }, [visible])
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const isOpen = () => openings.length > 0

export function useOverlayOpen(): boolean {
  return useSyncExternalStore(subscribe, isOpen, isOpen)
}
