import { act } from '@testing-library/react-native'
import { Alert } from 'react-native'

type Leave = () => unknown
type IsOpen = () => boolean

/** The form asks once, in the words every form without its own uses, stays on Cancel and closes on Discard. */
export async function expectAskedBeforeClosing(leave: Leave, isOpen: IsOpen, message = 'Your unsaved changes will be lost.') {
  const alert = jest.spyOn(Alert, 'alert').mockReset().mockImplementation(() => undefined)
  const answer = (style: 'cancel' | 'destructive') => act(async () => alert.mock.lastCall?.[2]?.find((button) => button.style === style)?.onPress?.())
  await leave()
  expect(alert).toHaveBeenCalledTimes(1)
  expect(alert.mock.lastCall?.[1]).toBe(message)
  await answer('cancel')
  expect(isOpen()).toBe(true)
  await leave()
  expect(alert).toHaveBeenCalledTimes(2)
  await answer('destructive')
  expect(isOpen()).toBe(false)
  alert.mockRestore()
}

export async function expectClosedAtOnce(leave: Leave, isOpen: IsOpen) {
  const alert = jest.spyOn(Alert, 'alert').mockReset().mockImplementation(() => undefined)
  await leave()
  expect(alert).not.toHaveBeenCalled()
  expect(isOpen()).toBe(false)
  alert.mockRestore()
}
