import type { ReactNode } from 'react'

type WindowProps = Readonly<{ children: ReactNode; onRequestClose: () => void; visible?: boolean }>

/**
 * React Native with a `Modal` a test can reach, for `jest.mock('react-native', …)`: on Android,
 * Back comes to a native window as `fireEvent(getByTestId('native-window'), 'requestClose')`.
 */
export function reactNativeWithWindow() {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  const Modal = ({ children, onRequestClose, visible = true }: WindowProps) => (
    visible ? <native.View {...{ testID: 'native-window', onRequestClose }}>{children}</native.View> : null
  )
  return Object.create(native, { Modal: { value: Modal } }) as typeof native
}
