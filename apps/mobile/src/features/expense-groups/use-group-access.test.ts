import { renderHook } from '@testing-library/react-native'

import { useGroupAccess } from './use-group-access'

let mockHousehold: Record<string, unknown>
let mockDemo = false
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => mockHousehold }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => mockDemo }))

const household = (role: string) => ({ data: { viewerAppuserKey: 7, members: [{ appuserKey: 7, role }] }, isInitialFailure: false })

it.each([
  ['an owner', household('owner'), false, true],
  ['a member', household('member'), false, true],
  ['nobody while the role is being read', { data: undefined, isInitialFailure: false }, false, false],
  ['nobody when the role can not be read', { data: undefined, isInitialFailure: true }, false, false],
  ['no viewer', household('viewer'), false, false],
  ['not the demo account', household('owner'), true, false],
])('offers changes to a group to %s', async (_label, query, demo, canWrite) => {
  mockHousehold = query
  mockDemo = demo
  const { result } = await renderHook(() => useGroupAccess())
  expect(result.current.canWrite).toBe(canWrite)
})

it('reads the role again when asked', async () => {
  const refetch = jest.fn()
  mockHousehold = { data: undefined, isInitialFailure: true, refetch }
  mockDemo = false
  const { result } = await renderHook(() => useGroupAccess())
  await result.current.refetch()
  expect(refetch).toHaveBeenCalledTimes(1)
})
