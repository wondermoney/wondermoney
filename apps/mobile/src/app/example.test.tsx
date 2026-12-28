import { render } from '@testing-library/react-native'

import ExampleDataRoute from './example'

const mockLock = { enabled: true, isLoaded: true, locked: true, unlock: jest.fn(async () => false) }
jest.mock('@/components/providers/app-lock-provider', () => ({ useAppLock: () => mockLock }))
jest.mock('@/features/example-data/example-route', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native')
  return { ExampleRoute: () => createElement(Text, null, 'the example') }
})

it('keeps the example data behind the app lock', async () => {
  const view = await render(<ExampleDataRoute />)
  expect(view.queryByText('the example')).toBeNull()

  mockLock.locked = false
  await view.rerender(<ExampleDataRoute />)
  expect(view.getByText('the example')).toBeOnTheScreen()
})
