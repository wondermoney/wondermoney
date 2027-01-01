import { createContext, type ReactNode, useContext, useState } from 'react'
import { Modal as NativeModal, type ModalProps, StyleSheet, View } from 'react-native'

import { useOpenAlerts } from '@/lib/security/guard-alerts'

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
  // The lock has a cover over an open alert as well, which is the one to read out then.
  const alertOpen = useOpenAlerts() > 0
  const [open, setOpen] = useState(false)
  const next = visible && (open || cover === null)
  if (next !== open) setOpen(next)
  return (
    <NativeModal {...props} visible={next}>
      <View
        accessibilityElementsHidden={cover !== null}
        collapsable={false}
        importantForAccessibility={cover === null ? 'auto' : 'no-hide-descendants'}
        style={[styles.content, { pointerEvents: cover === null ? 'auto' : 'none' }]}
      >
        {children}
      </View>
      {cover === null ? null : (
        <View accessibilityElementsHidden={alertOpen} accessibilityViewIsModal={!alertOpen} style={StyleSheet.absoluteFill}>{cover}</View>
      )}
    </NativeModal>
  )
}

const styles = StyleSheet.create({ content: { flex: 1 } })
