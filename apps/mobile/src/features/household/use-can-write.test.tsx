import { renderHook } from '@testing-library/react-native'

import { useCanWrite } from './use-can-write'

let mockDemo = false
let mockMembers = { roleConfirmed: true, readOnly: false }
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => mockDemo }))
jest.mock('./use-household-members', () => ({ useHouseholdMembers: () => mockMembers }))

it.each([
  ['a member', false, { roleConfirmed: true, readOnly: false }, true],
  ['a viewer', false, { roleConfirmed: true, readOnly: true }, false],
  ['someone whose role is not known', false, { roleConfirmed: false, readOnly: false }, false],
  ['the demo', true, { roleConfirmed: true, readOnly: false }, false],
])('for %s (demo %s)', async (_who, demo, members, expected) => {
  mockDemo = demo
  mockMembers = members
  expect((await renderHook(useCanWrite)).result.current).toBe(expected)
})
