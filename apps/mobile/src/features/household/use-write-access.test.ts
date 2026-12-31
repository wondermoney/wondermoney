import { renderHook } from '@testing-library/react-native'

import { useHouseholdWriteAccess } from './use-write-access'

let mockHousehold: Record<string, unknown>
let mockDemo = false
jest.mock('./use-household', () => ({ useHousehold: () => mockHousehold }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => mockDemo }))

const household = (role: string) => ({ data: { viewerAppuserKey: 7, members: [{ appuserKey: 7, role }] }, isInitialFailure: false })

it.each([
  ['checking while the household loads', { data: undefined, isInitialFailure: false }, false, 'checking'],
  ['refused when it can not be read', { data: undefined, isInitialFailure: true }, false, 'refused'],
  ['still allowed when only a refresh failed', { ...household('owner'), isError: true, isRefreshFailure: true }, false, 'allowed'],
  ['still refused to a viewer when a refresh failed', { ...household('viewer'), isError: true, isRefreshFailure: true }, false, 'refused'],
  ['refused to a viewer', household('viewer'), false, 'refused'],
  ['refused to the demo account, an owner by role', household('owner'), true, 'refused'],
  ['allowed to a member', household('member'), false, 'allowed'],
  ['allowed to someone who lives alone', household('owner'), false, 'allowed'],
  ['allowed on a server that does not name the viewer', { data: { viewerAppuserKey: null, members: [] }, isInitialFailure: false }, false, 'allowed'],
])('is %s', async (_label, query, demo, access) => {
  mockHousehold = query
  mockDemo = demo
  const { result } = await renderHook(() => useHouseholdWriteAccess())
  expect(result.current.access).toBe(access)
})
