import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { archivedGoalsKey, goalActivityKey } from './query-keys'
import { classifyGoalWriteFailure, useGoalMutations } from './use-goal-mutations'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
let mockEpochId = 8
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: mockEpochId, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

let mockFeatures: { goalAmountCurrency?: boolean; goalMoneyNotes?: boolean } = {}
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { goalAmountCurrency?: boolean; goalMoneyNotes?: boolean }) => boolean | undefined) => select(mockFeatures) === true,
}))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

const concurrentMutations = [
  { label: 'metadata', value: { kind: 'metadata', goalId: 3, value: { name: 'Reserve' } } as const },
  { label: 'link', value: { kind: 'link', goalId: 3, accountId: 42 } as const },
  { label: 'unlink', value: { kind: 'unlink', goalId: 3, accountId: 42 } as const },
  { label: 'assign', value: { kind: 'assign', goalId: 3, amount: 10.25 } as const },
  { label: 'move-out', value: { kind: 'move-out', goalId: 3, amount: 10.25 } as const },
  { label: 'undo-funding', value: { kind: 'undo-funding', goalId: 3, fundingId: 31 } as const },
  { label: 'archive', value: { kind: 'archive', goalId: 3 } as const },
  { label: 'restore', value: { kind: 'restore', goalId: 3 } as const },
]
const concurrencyCases = concurrentMutations.flatMap((first) => concurrentMutations.map((second) => [first.label, second.label, first.value, second.value] as const))

describe('goal guarded writes', () => {
  beforeEach(() => { mockEpochId = 8; mockFeatures = {}; mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it.each(['assign', 'move-out'] as const)('names the currency of an amount (%s) only to a server that takes it', async (kind) => {
    const { client, wrapper } = setup()
    mockWrite.mockResolvedValue({ raw: 'entity' })
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    const write = () => act(async () => { await hook.result.current.mutateAsync({ kind, goalId: 3, amount: 10, currency: 'KWD' }) })
    // An older self-hosted server refuses a body with a field it does not know.
    await write()
    mockFeatures = { goalAmountCurrency: true }
    await hook.rerender(undefined)
    await write()
    expect(mockWrite.mock.calls.map(([, options]) => options.body)).toEqual([{ amount: 10 }, { amount: 10, currency: 'KWD' }])
    await hook.unmount(); client.clear()
  })

  it.each(['assign', 'move-out'] as const)('sends the note of an amount (%s), and says whether the server takes one', async (kind) => {
    const { client, wrapper } = setup()
    mockWrite.mockResolvedValue({ raw: 'entity' })
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    expect(hook.result.current.takesNote).toBe(false)
    mockFeatures = { goalMoneyNotes: true }
    await hook.rerender(undefined)
    expect(hook.result.current.takesNote).toBe(true)
    await act(async () => { await hook.result.current.mutateAsync({ kind, goalId: 3, amount: 10, note: 'Holiday pay' }) })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ amount: 10, note: 'Holiday pay' })
    await hook.unmount(); client.clear()
  })

  it('marks a cached debt strategy stale when a goal is archived', async () => {
    const { client, wrapper } = setup()
    const strategyKey = ['goals', 'debt-strategy', 8]
    client.setQueryData(strategyKey, { debtIds: [3, 4] })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit() })
    const hook = await renderHook(() => useGoalMutations(), { wrapper })

    await act(async () => { await hook.result.current.mutateAsync({ kind: 'archive', goalId: 3 }) })

    expect(client.getQueryState(strategyKey)?.isInvalidated).toBe(true)
    await hook.unmount(); client.clear()
  })

  it.each([
    [{ kind: 'metadata', goalId: 3, value: { name: 'Reserve' } }, 'PATCH', '/v1/goals/3', { name: 'Reserve' }],
    [{ kind: 'link', goalId: 3, accountId: 42 }, 'POST', '/v1/goals/3/accounts', { accountKey: 42 }],
    [{ kind: 'unlink', goalId: 3, accountId: 42 }, 'DELETE', '/v1/goals/3/accounts/42', undefined],
    [{ kind: 'assign', goalId: 3, amount: 10.25 }, 'POST', '/v1/goals/3/assign', { amount: 10.25 }],
    [{ kind: 'move-out', goalId: 3, amount: 10.25 }, 'POST', '/v1/goals/3/move-out', { amount: 10.25 }],
    [{ kind: 'undo-funding', goalId: 3, fundingId: 31 }, 'DELETE', '/v1/goals/3/fund-transaction/31', undefined],
    [{ kind: 'archive', goalId: 3 }, 'DELETE', '/v1/goals/3', undefined],
    [{ kind: 'restore', goalId: 3 }, 'POST', '/v1/goals/3/restore', undefined],
  ] as const)('uses the exact one-shot contract and only invalidates current goal and budget reads after commit', async (mutation, method, path, body) => {
    const { client, wrapper } = setup()
    client.setQueryData(['goals', 8], { canonical: 'list' })
    client.setQueryData(['goals', 'archived', 8], { canonical: 'archived-list' })
    client.setQueryData(['goal', 8, 3], { canonical: 'detail' })
    client.setQueryData(['goal-activity', 8, 3], { canonical: 'activity' })
    client.setQueryData(['accounts', 8], { canonical: 'accounts' })
    client.setQueryData(['budgets', 'month', 8, 2, 2026, 11], { canonical: 'budget-month' })
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const raw = method === 'DELETE' ? undefined : { raw: 'entity' }
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(raw); return raw })
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync(mutation) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method, path })
    expect(mockWrite.mock.calls[0][1].body).toEqual(body)
    expect(invalidate).toHaveBeenCalledTimes(6)
    expect(invalidate.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ['goals', 8], exact: true },
      { queryKey: ['goals', 'archived', 8], exact: true },
      { queryKey: ['goal', 8, 3], exact: true },
      { queryKey: ['goal-activity', 8, 3], exact: true },
      { queryKey: ['goals', 'debt-strategy', 8], exact: true },
      { predicate: expect.any(Function) },
    ])
    expect(client.getQueryState(['budgets', 'month', 8, 2, 2026, 11])?.isInvalidated).toBe(true)
    expect(client.getQueryState(['accounts', 8])?.isInvalidated).toBe(false)
    expect(client.getQueryData(['accounts', 8])).toEqual({ canonical: 'accounts' })
    expect(client.getQueryData(['goal', 8, 3])).not.toEqual(raw)
    expect(client.getMutationCache().getAll()[0].options).toMatchObject({ retry: false, networkMode: 'always' })
    await hook.unmount(); client.clear()
  })

  it.each(['network', 'invalid-response'] as const)('marks an ambiguous %s reserve outcome unknown and blocks every write kind until explicit recovery', async (code) => {
    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    mockWrite.mockRejectedValue(new ApiError(code))
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ kind: 'assign', goalId: 3, amount: 10 })).rejects.toMatchObject({ code }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(invalidate).not.toHaveBeenCalled()
    expect(hook.result.current.isGoalUnknown(3)).toBe(true)
    expect(hook.result.current.isGoalWriteBlocked(3)).toBe(true)
    for (const { value } of concurrentMutations) {
      await act(async () => { await expect(hook.result.current.mutateAsync(value)).rejects.toThrow('blocked') })
    }
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await act(() => hook.result.current.clearGoalUnknown(3))
    expect(hook.result.current.isGoalWriteBlocked(3)).toBe(false)
    mockWrite.mockResolvedValue(undefined)
    await act(async () => { await hook.result.current.mutateAsync({ kind: 'move-out', goalId: 3, amount: 5 }) })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    await hook.unmount(); client.clear()
  })

  it.each(['assign', 'move-out'] as const)('sends no second %s after a server error that may have come too late', async (kind) => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    for (const status of [500, 502, 504]) {
      mockWrite.mockClear()
      mockWrite.mockRejectedValue(new ApiError('http', status))
      await act(async () => { await expect(hook.result.current.mutateAsync({ kind, goalId: 3, amount: 10 })).rejects.toMatchObject({ status }) })
      expect(hook.result.current.isGoalWriteBlocked(3)).toBe(true)
      await act(async () => { await expect(hook.result.current.mutateAsync({ kind, goalId: 3, amount: 10 })).rejects.toThrow('blocked') })
      expect(mockWrite).toHaveBeenCalledTimes(1)
      await act(() => hook.result.current.clearGoalUnknown(3))
    }
    await hook.unmount(); client.clear()
  })

  it.each([400, 409, 501])('does not lock a goal after a %s, which saved nothing', async (status) => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValue(new ApiError('http', status))
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ kind: 'assign', goalId: 3, amount: 10 })).rejects.toMatchObject({ status }) })
    expect(hook.result.current.isGoalWriteBlocked(3)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('reads the activity again after an undo was refused, as it may have been undone elsewhere', async () => {
    const { client, wrapper } = setup()
    client.setQueryData(goalActivityKey(8, 3), {})
    mockWrite.mockRejectedValue(new ApiError('http', 400))
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ kind: 'undo-funding', goalId: 3, fundingId: 31 })).rejects.toMatchObject({ status: 400 }) })
    expect(client.getQueryState(goalActivityKey(8, 3))?.isInvalidated).toBe(true)
    expect(hook.result.current.isGoalWriteBlocked(3)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('does not lock a goal after a write that never left the phone', async () => {
    const { client, wrapper } = setup()
    const unsent = new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' })
    mockWrite.mockRejectedValue(unsent)
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ kind: 'assign', goalId: 3, amount: 10 })).rejects.toBe(unsent) })
    expect(hook.result.current.isGoalWriteBlocked(3)).toBe(false)
    expect(classifyGoalWriteFailure(unsent)).toBe('unsent')
    await hook.unmount(); client.clear()
  })

  it('rejects an empty metadata write before transport or invalidation and releases the goal lock', async () => {
    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => {
      await expect(hook.result.current.mutateAsync({ kind: 'metadata', goalId: 3, value: {} as never })).rejects.toMatchObject({ name: 'ZodError' })
    })
    expect(mockWrite).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    expect(hook.result.current.isGoalPending(3)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it.each(concurrencyCases)('keeps one authoritative per-goal lock for %s then %s', async (_firstLabel, _secondLabel, firstMutation, secondMutation) => {
    const { client, wrapper } = setup()
    let resolve!: () => void
    mockWrite.mockReturnValue(new Promise<void>((done) => { resolve = done }))
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync(firstMutation) })
    expect(hook.result.current.isGoalPending(3)).toBe(true)
    await act(async () => {
      await expect(hook.result.current.mutateAsync(secondMutation)).rejects.toThrow('blocked')
    })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(hook.result.current.isGoalPending(3)).toBe(true)
    await act(async () => { resolve(); await first })
    await waitFor(() => expect(hook.result.current.isGoalPending(3)).toBe(false))
    await hook.unmount(); client.clear()
  })

  it('keeps failure categories distinct and transitions access boundaries', async () => {
    expect(classifyGoalWriteFailure(new ApiError('demo-forbidden', 403))).toBe('demo')
    expect(classifyGoalWriteFailure(new ApiError('mfa-required', 401))).toBe('mfa')
    expect(classifyGoalWriteFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyGoalWriteFailure(new ApiError('cancelled'))).toBe('cancelled')
    expect(classifyGoalWriteFailure(new ApiError('network'))).toBe('network-ambiguous')
    expect(classifyGoalWriteFailure(new ApiError('invalid-response'))).toBe('invalid-response')
    expect(classifyGoalWriteFailure(new ApiError('http', 400))).toBe('refused')
    expect(classifyGoalWriteFailure(new ApiError('http', 409))).toBe('refused')
    expect(classifyGoalWriteFailure(new ApiError('http', 500))).toBe('general')
    expect(classifyGoalWriteFailure(new Error('unknown'))).toBe('general')
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValue(new ApiError('mfa-required'))
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ kind: 'unlink', goalId: 3, accountId: 42 })).rejects.toBeInstanceOf(ApiError) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })

  it('does not replay a reserve write after trusted 401 recovery fails', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValue(new ApiError('auth-session', 401))
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ kind: 'assign', goalId: 3, amount: 10 })).rejects.toMatchObject({ code: 'auth-session' }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(hook.result.current.isGoalUnknown(3)).toBe(false)
    await hook.unmount(); client.clear()
  })
})

describe.each(['assign', 'move-out'] as const)('the key of %s without an answer', (kind) => {
  const type = kind === 'assign' ? 'assigned' : 'moved_out'
  type Entry = Readonly<{ goalActivityKey: number; type: string; amount: number; occurredAt: string }>
  const entry = (goalActivityKey: number, values: Partial<Entry> = {}): Entry => ({
    goalActivityKey, type, amount: 50, occurredAt: new Date(Date.UTC(2026, 6, goalActivityKey)).toISOString(), ...values,
  })
  /** The activity was read, newest first as the API sends it, a page at a time. */
  const read = (client: QueryClient, ...pages: Entry[][]) => act(async () => {
    client.setQueryData(goalActivityKey(mockEpochId, 3), { pages: pages.map((activities) => ({ activities, limit: 25, offset: 0, total: 40 })), pageParams: pages.map((_page, index) => index * 25) })
  })
  const lost = new ApiError('network')
  const keys = () => mockWrite.mock.calls.map(([, { requestKey }]) => requestKey as string)
  const open = async (client: QueryClient) => {
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useGoalMutations(), { wrapper })
    return {
      ...hook,
      /** Sends one without waiting for its answer. */
      start: async (amount = 50) => {
        let answered!: Promise<unknown>
        await act(async () => { answered = hook.result.current.mutateAsync({ kind, goalId: 3, amount }).catch((error: unknown) => error) })
        return { answered }
      },
      /** What the page does once the goal was read again. */
      unlock: () => act(async () => hook.result.current.clearGoalUnknown(3)),
      save: async (amount = 50) => {
        let outcome: unknown
        await act(async () => { outcome = await hook.result.current.mutateAsync({ kind, goalId: 3, amount }).catch((error: unknown) => error) })
        return outcome
      },
    }
  }
  const answers = (...given: (ApiError | undefined)[]) => {
    for (const answer of given) {
      if (answer) mockWrite.mockRejectedValueOnce(answer)
      else mockWrite.mockResolvedValueOnce(undefined)
    }
  }
  /** Loses a save of 50 over `before`, reads `after`, saves 50 again, and says whether that had the same key. */
  const keepsKey = async (before: Entry[][] | null, after: Entry[][] | null, failure = lost) => {
    const { client } = setup()
    if (before) await read(client, ...before)
    answers(failure, undefined)
    const page = await open(client)
    await page.save()
    if (after) await read(client, ...after)
    await page.unlock()
    await page.save()
    expect(keys()).toHaveLength(2)
    await page.unmount(); client.clear()
    return keys()[0] === keys()[1]
  }

  beforeEach(() => { mockEpochId = 8; mockFeatures = {}; mockWrite.mockReset() })

  it.each([['no answer', lost], ['a gateway timeout', new ApiError('http', 504)], ['an answer it cannot read', new ApiError('invalid-response')]])('stays after %s while the goal was read without it', async (_name, failure) => {
    expect(await keepsKey([[entry(5, { amount: 20 })]], [[entry(5, { amount: 20 })]], failure)).toBe(true)
  })

  it('goes once the activity shows it, so the same amount again is another entry', async () => {
    expect(await keepsKey([[entry(5)]], [[entry(6), entry(5)]])).toBe(false)
  })

  it('goes when the first entry of a goal shows it', async () => {
    expect(await keepsKey([[]], [[entry(1)]])).toBe(false)
  })

  it.each([
    ['one of the same amount from before', [entry(5)]],
    ['another amount', [entry(6, { amount: 20 }), entry(5)]],
    ['another kind', [entry(6, { type: kind === 'assign' ? 'moved_out' : 'assigned' }), entry(5)]],
  ])('stays when the activity shows %s', async (_name, after) => {
    expect(await keepsKey([[entry(5)]], [after])).toBe(true)
  })

  it('stays when the latest entry from before had the same amount', async () => {
    const before = [entry(6), entry(5, { amount: 20 })]
    expect(await keepsKey([before], [before])).toBe(true)
  })

  it('stays when an older entry shows that was not loaded before', async () => {
    expect(await keepsKey([[entry(9, { amount: 20 }), entry(8)]], [[entry(9, { amount: 20 }), entry(8)], [entry(4)]])).toBe(true)
  })

  it('stays without a list to compare with, and when the read fails', async () => {
    expect(await keepsKey(null, [[entry(6)]])).toBe(true)
    mockWrite.mockReset()
    expect(await keepsKey([[entry(5)]], null)).toBe(true)
  })

  /** The Goals page lists the goal with what it holds, and reads that just before it assigns. */
  const list = (client: QueryClient, availableAmount: number, updatedAt?: number) => act(async () => {
    client.setQueryData(archivedGoalsKey(mockEpochId), { goals: [{ goalKey: 2, summary: { availableAmount: 7 } }, { goalKey: 3, summary: { availableAmount } }] }, { updatedAt })
  })
  const moved = kind === 'assign' ? 50 : -50

  it.each([
    ['goes once the list shows the money', 100.1 + moved, false],
    ['stays while the list shows the amount from before', 100.1, true],
    ['stays when the list shows another change', 100.1 + moved / 2, true],
    ['stays when the list shows a move the other way', 100.1 - moved, true],
  ])('without the activity, %s', async (_name, now, isKept) => {
    const { client } = setup()
    await list(client, 100.1)
    answers(lost, undefined)
    const page = await open(client)
    await page.save()
    await list(client, now)
    await page.unlock()
    await page.save()
    expect(keys()[0] === keys()[1]).toBe(isKept)
    await page.unmount(); client.clear()
  })

  it('goes by the list when that was read after the activity of a goal opened earlier', async () => {
    const { client } = setup()
    await read(client, [entry(5)])
    await list(client, 100, Date.now() + 1000)
    answers(lost, undefined)
    const page = await open(client)
    await page.save()
    await list(client, 100 + moved, Date.now() + 2000)
    await page.unlock()
    await page.save()
    expect(new Set(keys()).size).toBe(2)
    await page.unmount(); client.clear()
  })

  it('does not go by a list older than the activity: what it shows now may have been there before', async () => {
    const { client } = setup()
    await list(client, 100, Date.now() - 60_000)
    await read(client, [entry(5)])
    answers(lost, undefined)
    const page = await open(client)
    await page.save()
    await list(client, 100 + moved)
    await page.unlock()
    await page.save()
    expect(new Set(keys()).size).toBe(1)
    await page.unmount(); client.clear()
  })

  it('goes once the save is confirmed', async () => {
    const { client } = setup()
    answers(lost, undefined, undefined)
    const page = await open(client)
    await page.save()
    await page.unlock()
    await page.save()
    await page.save()
    const [first, second, third] = keys()
    expect(second).toBe(first)
    expect(third).not.toBe(first)
    await page.unmount(); client.clear()
  })

  it('goes with a changed amount, until the API says that the first one arrived', async () => {
    const { client } = setup()
    answers(lost, new ApiError('http', 422, { serverCode: 'request_key_reused' }), undefined)
    const page = await open(client)
    await page.save(50)
    await page.unlock()
    expect(await page.save(30)).toEqual(new ApiError('network'))
    await page.unlock()
    await page.save(30)
    const [first, second, third] = keys()
    expect(second).toBe(first)
    expect(third).not.toBe(first)
    await page.unmount(); client.clear()
  })

  it('goes when the first amount shows after a changed one got no answer either', async () => {
    const { client } = setup()
    await read(client, [])
    answers(lost, lost, undefined)
    const page = await open(client)
    await page.save(50)
    await page.unlock()
    await page.save(30)
    await read(client, [entry(1)])
    await page.unlock()
    await page.save(30)
    const [first, second, third] = keys()
    expect(second).toBe(first)
    expect(third).not.toBe(first)
    await page.unmount(); client.clear()
  })

  it('stays when the page was left and opened again, and still goes once it shows', async () => {
    const { client } = setup()
    await read(client, [entry(5)])
    answers(lost, lost, undefined)
    for (const shown of [[entry(5)], [entry(6), entry(5)], []]) {
      const page = await open(client)
      await page.save()
      await page.unmount()
      await read(client, shown)
    }
    const [first, second, third] = keys()
    expect(second).toBe(first)
    expect(third).not.toBe(first)
    client.clear()
  })

  it.each([
    ['another session', async () => { mockEpochId = 9 }],
    ['a sign-out', async (client: QueryClient) => { client.clear() }],
  ])('never passes to %s', async (_name, change) => {
    const { client } = setup()
    answers(lost, undefined)
    const before = await open(client)
    await before.save()
    await before.unmount()
    await change(client)
    const after = await open(client)
    await after.save()
    expect(new Set(keys()).size).toBe(2)
    await after.unmount(); client.clear()
  })

  it('never passes to who signs in while it is still on its way', async () => {
    const { client } = setup()
    let fail: () => void = () => undefined
    mockWrite.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(lost) })).mockResolvedValueOnce(undefined)
    const before = await open(client)
    const first = await before.start()
    await before.unmount()
    client.clear()
    await act(async () => { fail(); await first.answered })
    const after = await open(client)
    await after.save()
    expect(new Set(keys()).size).toBe(2)
    await after.unmount(); client.clear()
  })

  it('is used by a page opened again while the save is still on its way', async () => {
    const { client } = setup()
    let fail: () => void = () => undefined
    mockWrite.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(lost) })).mockResolvedValue(undefined)
    const before = await open(client)
    const first = await before.start()
    await before.unmount()
    const after = await open(client)
    const same = await after.start()
    await act(async () => { fail(); await Promise.all([first.answered, same.answered]) })
    // The same one joins it; nothing more was sent.
    expect(keys()).toHaveLength(1)
    await after.unlock()
    await after.save()
    expect(new Set(keys()).size).toBe(1)
    await after.unmount(); client.clear()
  })

  it('makes a changed amount wait for the one on its way', async () => {
    const { client } = setup()
    let fail: () => void = () => undefined
    mockWrite.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(lost) })).mockResolvedValue(undefined)
    const before = await open(client)
    const first = await before.start(50)
    await before.unmount()
    const after = await open(client)
    const changed = await after.start(30)
    expect(keys()).toHaveLength(1)
    await act(async () => { fail(); await Promise.all([first.answered, changed.answered]) })
    expect(keys()).toHaveLength(2)
    expect(new Set(keys()).size).toBe(1)
    await after.unmount(); client.clear()
  })

  it('stays with a refusal of the repeat', async () => {
    const { client } = setup()
    answers(lost, new ApiError('http', 429), undefined)
    const page = await open(client)
    await page.save()
    await page.unlock()
    await page.save()
    await page.save()
    expect(new Set(keys()).size).toBe(1)
    await page.unmount(); client.clear()
  })
})
