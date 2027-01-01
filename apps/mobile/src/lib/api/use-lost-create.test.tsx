import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createQueryClient } from '@/lib/query/query-client'

import { ApiError, isUnsentWrite } from './errors'
import { LostCreateArrivedError } from './lost-create'
import { useLostCreate } from './use-lost-create'

type Item = { id: number; name: string }
const list = (...names: string[]): Item[] => names.map((name, index) => ({ id: index + 1, name }))
const read = jest.fn<Promise<Item[]>, []>()
let opened: QueryClient | null = null

async function setup(client: QueryClient = new QueryClient()) {
  opened = client
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const mount = () => renderHook(() => useLostCreate<{ name: string }, Item[]>({ blockedKey: ['lost', 1], listKey: ['list', 1], read, entries: (items) => items }), { wrapper })
  const view = await mount()
  const lose = (name: string) => act(async () => { view.result.current.block({ name }) })
  const check = () => act(async () => { await view.result.current.checkList() })
  return { check, client, lose, mount, view }
}

describe('a create whose answer was lost', () => {
  beforeEach(() => { read.mockReset(); read.mockResolvedValue(list('Food')) })
  afterEach(async () => { await cleanup(); opened?.clear() })

  it('blocks until the list has been read, and fills the list with what was read', async () => {
    const { check, client, lose, view } = await setup()
    expect(view.result.current.isBlocked()).toBe(false)
    await lose('Travel')
    await waitFor(() => expect(view.result.current.blocked).toEqual({ payload: { name: 'Travel' } }))
    await check()
    await waitFor(() => expect(view.result.current.blocked).toBeNull())
    expect(client.getQueryData(['list', 1])).toEqual(list('Food'))
  })

  it('stays blocked when the list cannot be read', async () => {
    const { lose, view } = await setup()
    await lose('Travel')
    read.mockRejectedValueOnce(new ApiError('network'))
    await act(async () => { await expect(view.result.current.checkList()).rejects.toBeInstanceOf(ApiError) })
    expect(view.result.current.isBlocked()).toBe(true)
  })

  it('stays blocked when the list was asked for before another create was lost', async () => {
    const { check, lose, view } = await setup()
    await lose('Travel')
    // The form and the list page both read after the first loss. The form lifts the block, and the next create is lost too.
    let answer: (items: Item[]) => void = () => undefined
    read.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    const early = view.result.current.checkList()
    await check()
    await lose('Travel')
    await act(async () => { answer(list('Food')); await early })
    expect(view.result.current.isBlocked()).toBe(true)
  })

  it('reads the list before every further create, and stops only when one with the same name has appeared', async () => {
    const { check, lose, view } = await setup()
    await view.result.current.beforeCreate()
    expect(read).not.toHaveBeenCalled()
    await lose('Travel')
    await check()
    read.mockResolvedValue(list('Food', 'Hotels'))
    await view.result.current.beforeCreate()
    read.mockResolvedValue(list('Food', 'Hotels', 'Travel'))
    await expect(view.result.current.beforeCreate()).rejects.toBeInstanceOf(LostCreateArrivedError)
    // The person was told, so the one that was held can now be sent, until yet another one appears.
    await view.result.current.beforeCreate()
    read.mockResolvedValue(list('Food', 'Hotels', 'Travel', 'Travel'))
    await expect(view.result.current.beforeCreate()).rejects.toBeInstanceOf(LostCreateArrivedError)
  })

  it('does not take one the list already showed, or one made since with an answer, for the lost one', async () => {
    const { check, lose, view } = await setup()
    await lose('Food')
    await check()
    await view.result.current.beforeCreate()
    view.result.current.answered(2)
    read.mockResolvedValue(list('Food', 'Food'))
    await expect(view.result.current.beforeCreate()).resolves.toBeUndefined()
  })

  it('keeps watching for the first when a second one is lost', async () => {
    const { check, lose, view } = await setup()
    await lose('Travel')
    await check()
    await lose('Hotels')
    // The read that lifts the second block shows the first one, which nobody was told about.
    read.mockResolvedValue(list('Food', 'Travel'))
    await check()
    await expect(view.result.current.beforeCreate()).rejects.toBeInstanceOf(LostCreateArrivedError)
    read.mockResolvedValue(list('Food', 'Travel', 'Hotels'))
    await expect(view.result.current.beforeCreate()).rejects.toBeInstanceOf(LostCreateArrivedError)
  })

  it('is lifted by the page of the list too, which waits for a connection', async () => {
    const { lose, view } = await setup(createQueryClient())
    await lose('Travel')
    onlineManager.setOnline(false)
    try {
      const reviewed = view.result.current.reviewList()
      await act(async () => { await Promise.resolve() })
      expect(read).not.toHaveBeenCalled()
      expect(view.result.current.isBlocked()).toBe(true)
      await act(async () => { onlineManager.setOnline(true); await reviewed })
      expect(view.result.current.isBlocked()).toBe(false)
    } finally { onlineManager.setOnline(true) }
  })

  it('says that nothing was sent when the list cannot be read before a create', async () => {
    const { check, lose, view } = await setup()
    await lose('Travel')
    await check()
    read.mockRejectedValueOnce(new ApiError('http', 503))
    const failure = await view.result.current.beforeCreate().catch((error: unknown) => error)
    expect(isUnsentWrite(failure)).toBe(true)
  })

  it('does not wait for a connection: offline the read fails and nothing is sent later', async () => {
    const { check, lose, view } = await setup(createQueryClient())
    await lose('Travel')
    await check()
    onlineManager.setOnline(false)
    try {
      read.mockRejectedValueOnce(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))
      await expect(view.result.current.beforeCreate()).rejects.toBeInstanceOf(ApiError)
      expect(read).toHaveBeenCalledTimes(2)
    } finally { onlineManager.setOnline(true) }
  })

  it('is not forgotten while no page that shows it is open', async () => {
    jest.useFakeTimers()
    try {
      const { check, lose, mount, view } = await setup(createQueryClient())
      await lose('Travel')
      await check()
      await view.unmount()
      await act(async () => { await jest.advanceTimersByTimeAsync(60 * 60_000) })
      const later = await mount()
      read.mockResolvedValue(list('Food', 'Travel'))
      await expect(later.result.current.beforeCreate()).rejects.toBeInstanceOf(LostCreateArrivedError)
      await act(async () => { later.result.current.block({ name: 'Hotels' }) })
      await later.unmount()
      await act(async () => { await jest.advanceTimersByTimeAsync(60 * 60_000) })
      expect((await mount()).result.current.isBlocked()).toBe(true)
      } finally { jest.useRealTimers() }
  })
})
