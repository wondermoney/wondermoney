import { createContext, type ReactNode, useContext, useState } from 'react'
import { Modal as NativeModal, type ModalProps, StyleSheet, View } from 'react-native'

/** The lock screen while the app is locked, null otherwise; set by `AppLockGate`. */
export const LockCoverContext = createContext<ReactNode>(null)

/**
 * React Native's `Modal`, which the app lock can cover. Every sheet, menu and full-screen window uses
 * it: a Modal is drawn above the page, so the page's own cover doesn't reach it. An open one stays
 * open under a cover of its own, with what was typed in it, and one that would open while the app is
 * locked opens after the unlock.
 */
export function Modal({ children, visible = true, ...props }: ModalProps) {
  const cover = useContext(LockCoverContext)
  const [open, setOpen] = useState(false)
  const next = visible && (open || cover === null)
  if (next !== open) setOpen(next)
  return (
    <NativeModal {...props} visible={next}>
      {children}
      {cover === null ? null : <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>{cover}</View>}
    </NativeModal>
  )
}
