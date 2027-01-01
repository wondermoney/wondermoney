import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { createQueryClient } from '@/lib/query/query-client'

import { householdKey } from './query-keys'
import { useHouseholdWriteAccess } from './use-write-access'

const mockRead = jest.fn()
const mockRuntime = { runtime: { epochId: 7, apiClient: { read: mockRead } }, blockAccess: jest.fn() }
let mockDemo = false
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => mockRuntime }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => mockDemo }))

const household = (role: string) => ({ viewerAppuserKey: 7, members: [{ appuserKey: 7, role }] })
const offline = new ApiError('network')

let client: ReturnType<typeof createQueryClient>
/** Every answer the rule gave, so that one shown between two reads is seen too. */
let given: string[]
async function show() {
  const { result } = await renderHook(() => {
    const rule = useHouseholdWriteAccess()
    given.push(rule.access)
    return rule
  }, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  return result
}

/** Until the hook has had the answer, which the query client passes on a moment later. */
const readAgain = (result: { current: ReturnType<typeof useHouseholdWriteAccess> }) => act(async () => {
  await result.current.refetch()
  await new Promise((resolve) => setTimeout(resolve, 5))
})

beforeEach(() => {
  client = createQueryClient()
  given = []
  mockDemo = false
  mockRead.mockReset()
})
afterEach(() => {
  onlineManager.setOnline(true)
  client.clear()
})

it.each([
  ['refused to a viewer', household('viewer'), false, 'refused'],
  ['refused to the demo account, an owner by role', household('owner'), true, 'refused'],
  ['allowed to a member', household('member'), false, 'allowed'],
  ['allowed to someone who lives alone', household('owner'), false, 'allowed'],
  ['allowed on a server that does not name the viewer', { viewerAppuserKey: null, members: [] }, false, 'allowed'],
])('is %s', async (_label, answer, demo, access) => {
  mockDemo = demo
  mockRead.mockResolvedValue(answer)
  const result = await show()
  await waitFor(() => expect(result.current.access).toBe(access))
})

it('is checking while the household loads, and while there is no connection to load it', async () => {
  onlineManager.setOnline(false)
  mockRead.mockReturnValue(new Promise(() => {}))
  const result = await show()
  expect(result.current.access).toBe('checking')
  expect(mockRead).not.toHaveBeenCalled()

  await act(async () => { onlineManager.setOnline(true) })
  await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1))
  expect(result.current.access).toBe('checking')
})

describe('when the household could not be read', () => {
  it('is allowed, and stays so through each new attempt', async () => {
    mockRead.mockRejectedValue(offline)
    const result = await show()
    await waitFor(() => expect(result.current.access).toBe('allowed'))

    given = []
    await readAgain(result)
    mockRead.mockResolvedValue(household('owner'))
    await readAgain(result)
    expect(mockRead).toHaveBeenCalledTimes(3)
    expect(new Set(given)).toEqual(new Set(['allowed']))
  })

  it('is refused once an answer says the person can only view', async () => {
    mockRead.mockRejectedValueOnce(offline).mockResolvedValue(household('viewer'))
    const result = await show()
    await waitFor(() => expect(result.current.access).toBe('allowed'))
    await readAgain(result)
    expect(result.current.access).toBe('refused')
  })

  it('stays refused to the demo account', async () => {
    mockDemo = true
    mockRead.mockRejectedValue(offline)
    const result = await show()
    await waitFor(() => expect(client.getQueryState(householdKey(7))?.errorUpdateCount).toBe(1))
    await readAgain(result)
    expect(new Set(given)).toEqual(new Set(['refused']))
  })
})

describe('the last role read', () => {
  it.each([
    ['owner', 'allowed', 'finds no server', offline],
    ['viewer', 'refused', 'finds no server', offline],
    ['owner', 'allowed', 'gets an answer that makes no sense', new ApiError('invalid-response')],
    ['viewer', 'refused', 'gets an answer that makes no sense', new ApiError('invalid-response')],
  ])('of %s stays %s when a refresh %s', async (role, access, _what, error) => {
    mockRead.mockResolvedValueOnce(household(role)).mockRejectedValue(error)
    const result = await show()
    await waitFor(() => expect(result.current.access).toBe(access))
    given = []
    await readAgain(result)
    await readAgain(result)
    expect(mockRead).toHaveBeenCalledTimes(3)
    expect(new Set(given.concat(result.current.access))).toEqual(new Set([access]))
  })

  it.each([['owner', 'allowed'], ['viewer', 'refused']])('of %s is used from the start without a connection', async (role, access) => {
    onlineManager.setOnline(false)
    client.setQueryData(householdKey(7), household(role), { updatedAt: 1 })
    await show()
    expect(new Set(given)).toEqual(new Set([access]))
    expect(mockRead).not.toHaveBeenCalled()
  })
})
