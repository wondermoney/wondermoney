import { Stack, useRoute, useRouter } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import { useEffect, useState } from 'react'
import { Pressable, Text } from 'react-native'

/*
 * The offer's phase is kept by route key. The app lock replaces the whole (app) navigator, as the
 * layout here does, so the key has to be the same when it returns, and new for a new connection.
 */
let lock: (locked: boolean) => void = () => undefined
function LockingLayout() {
  const [locked, setLocked] = useState(false)
  useEffect(() => { lock = setLocked }, [])
  return locked ? <Text>locked</Text> : <Stack />
}

function Connections() {
  const router = useRouter()
  return (
    <>
      <Text testID="key">{useRoute().key}</Text>
      <Pressable accessibilityLabel="reconnect" onPress={() => router.replace('/banking?connection=success&again=1')} />
    </>
  )
}

it('keeps its route key through the app lock, and gets a new one for a new connection', async () => {
  await renderRouter({
    _layout: () => <Stack />,
    '(app)/_layout': LockingLayout,
    '(app)/banking': Connections,
  }, { initialUrl: '/banking?connection=success' })
  const key = () => String(screen.getByTestId('key').props.children)
  const before = key()

  await act(async () => lock(true))
  expect(screen.getByText('locked')).toBeOnTheScreen()
  await act(async () => lock(false))
  expect(key()).toBe(before)

  await fireEvent.press(screen.getByLabelText('reconnect'))
  expect(key()).not.toBe(before)
})
