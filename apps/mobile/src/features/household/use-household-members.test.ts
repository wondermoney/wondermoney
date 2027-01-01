import { renderHook } from '@testing-library/react-native'

import { ApiError } from '@/lib/api/errors'

import { useHouseholdMembers } from './use-household-members'

let mockHousehold: Record<string, unknown>
jest.mock('./use-household', () => ({ useHousehold: () => mockHousehold }))

const owner = { viewerAppuserKey: 7, members: [{ appuserKey: 7, role: 'owner', emailAddress: 'test-b1f0@wonder.money' }] }

it.each([
  ['before the first read', { data: undefined, error: null, isSuccess: false }, false],
  ['when it was read', { data: owner, error: null, isSuccess: true }, true],
  ['when only a refresh found no server', { data: owner, error: new ApiError('network'), isSuccess: false }, false],
  ['when only a refresh met a fault of the server', { data: owner, error: new ApiError('http', 502), isSuccess: false }, false],
  ['when a refresh was refused', { data: owner, error: new ApiError('http', 403, { serverCode: 'forbidden' }), isSuccess: false }, false],
  ['when a proxy answered the refresh', { data: owner, error: new ApiError('http', 403), isSuccess: false }, false],
  ['when the first read failed', { data: undefined, error: new ApiError('network'), isSuccess: false }, false],
])('knows whether the role is confirmed %s', async (_label, query, confirmed) => {
  mockHousehold = { refetch: jest.fn(), ...query }
  const { result } = await renderHook(() => useHouseholdMembers())
  expect(result.current).toMatchObject({ roleConfirmed: confirmed })
  expect(result.current.refetch).toBe(mockHousehold.refetch)
})
