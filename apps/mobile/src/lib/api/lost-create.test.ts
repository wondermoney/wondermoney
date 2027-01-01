import { onlineManager, type QueryClient, QueryObserver } from '@tanstack/react-query'
import { waitFor } from '@testing-library/react-native'

import { createQueryClient } from '@/lib/query/query-client'

import { ApiError } from './errors'
import { checkLostCreate, LostCreateArrivedError, noteAnsweredCreate, readAnew, readNow, rememberLostCreate } from './lost-create'

jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn() }))

const key = ['lost-example', 1]
const before = [{ id: 1, name: 'Travel' }, { id: 2, name: 'Food' }]

describe('a create without an answer', () => {
  let client: QueryClient
  beforeEach(() => { client = createQueryClient() })
  afterEach(() => { client.clear(); jest.useRealTimers() })

  const check = (now: { id: number; name: string }[]) => checkLostCreate(client, key, async () => now).then(() => 'sent', (error: unknown) => error instanceof LostCreateArrivedError ? 'arrived' : error)

  it('is found by an entry with its name that was not shown, and told once for each', async () => {
    rememberLostCreate(client, key, 'Travel', before)
    expect(await check(before)).toBe('sent')
    expect(await check([...before, { id: 3, name: 'Rent' }])).toBe('sent')
    const arrived = [...before, { id: 4, name: 'Travel' }]
    expect(await check(arrived)).toBe('arrived')
    expect(await check(arrived)).toBe('sent')
    expect(await check([...arrived, { id: 5, name: 'Travel' }])).toBe('arrived')
  })

  it('counts as shown in the list read after another one with its name was lost', async () => {
    rememberLostCreate(client, key, 'Travel', before)
    const both = [...before, { id: 4, name: 'Travel' }]
    rememberLostCreate(client, key, 'Travel', both)
    expect(await check(both)).toBe('sent')
    expect(await check([...both, { id: 5, name: 'Travel' }])).toBe('arrived')
  })

  it('is still looked for after another create was answered, which is not taken for it', async () => {
    rememberLostCreate(client, key, 'Travel', before)
    noteAnsweredCreate(client, key, 4)
    const answered = [...before, { id: 4, name: 'Travel' }]
    expect(await check(answered)).toBe('sent')
    expect(await check([...answered, { id: 5, name: 'Travel' }])).toBe('arrived')
  })

  it('is still looked for after another one was lost', async () => {
    rememberLostCreate(client, key, 'Travel', before)
    rememberLostCreate(client, key, 'Rent', before)
    expect(await check([...before, { id: 4, name: 'Travel' }])).toBe('arrived')
    expect(await check([...before, { id: 4, name: 'Travel' }, { id: 5, name: 'Rent' }])).toBe('arrived')
  })

  it('is still looked for before the next create an hour later', async () => {
    jest.useFakeTimers()
    rememberLostCreate(client, key, 'Travel', before)
    jest.advanceTimersByTime(60 * 60_000)
    await expect(checkLostCreate(client, key, async () => [...before, { id: 4, name: 'Travel' }])).rejects.toBeInstanceOf(LostCreateArrivedError)
  })

  it('leaves the next create unsent when the list cannot be read, and looks for it again after that', async () => {
    rememberLostCreate(client, key, 'Travel', before)
    await expect(checkLostCreate(client, key, async () => { throw new ApiError('network') })).rejects.toMatchObject({ code: 'network', writeDispatchState: 'pre-dispatch' })
    const read = jest.fn(async () => before)
    await checkLostCreate(client, key, read)
    await checkLostCreate(client, key, read)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('costs no extra read when no create was lost', async () => {
    const read = jest.fn(async () => before)
    await checkLostCreate(client, key, read)
    noteAnsweredCreate(client, key, 4)
    await checkLostCreate(client, key, read)
    expect(read).not.toHaveBeenCalled()
  })
})

it('reads a list anew: a read that began earlier neither answers nor counts as an answer', async () => {
  const client = createQueryClient()
  const answers: ((value: string) => void)[] = []
  const query = { queryKey: ['list'], queryFn: () => new Promise<string>((resolve) => { answers.push(resolve) }) }
  client.setQueryData(['list'], 'old')
  const earlier = readAnew(client, query).then(() => 'answered', () => 'replaced')
  await waitFor(() => expect(answers).toHaveLength(1))
  const now = readAnew(client, query)
  expect(await earlier).toBe('replaced')
  await waitFor(() => expect(answers).toHaveLength(2))
  answers.at(-1)!('new')
  expect(await now).toBe('new')
  answers[0]!('older')
  await Promise.resolve()
  expect(client.getQueryData(['list'])).toBe('new')
  client.clear()
})

it('reads a list anew once the connection is back, also when the page renders meanwhile', async () => {
  const client = createQueryClient()
  client.mount()
  client.setQueryData(['list'], 'old')
  const read = () => Promise.resolve('new')
  const observer = new QueryObserver(client, { queryKey: ['list'], queryFn: read })
  const close = observer.subscribe(() => undefined)
  try {
    onlineManager.setOnline(false)
    const now = readAnew(client, { queryKey: ['list'], queryFn: read })
    await waitFor(() => expect(client.getQueryState(['list'])?.fetchStatus).toBe('paused'))
    // A render gives the query the page's own function again.
    observer.setOptions({ queryKey: ['list'], queryFn: () => read() })
    onlineManager.setOnline(true)
    await expect(now).resolves.toBe('new')
  } finally {
    onlineManager.setOnline(true)
    close()
    client.unmount()
    client.clear()
  }
})

describe('reading a list at once', () => {
  let client: QueryClient
  let answers: ((value: string) => void)[]
  const answer = (index: number, value: string) => { answers[index]!(value) }
  const query = { queryKey: ['list'], queryFn: () => new Promise<string>((resolve) => { answers.push(resolve) }) }
  const asked = (times: number) => waitFor(() => expect(answers).toHaveLength(times))
  const shown = () => client.getQueryData(['list'])
  beforeEach(() => { client = createQueryClient(); answers = [] })
  afterEach(() => client.clear())

  it('never shows an older answer over a newer one: of two reads, the slower asks again', async () => {
    const slow = readNow(client, query)
    const quick = readNow(client, query)
    await asked(2)
    answer(1, 'newer')
    expect(await quick).toBe('newer')
    answer(0, 'older')
    await asked(3)
    expect(shown()).toBe('newer')
    answer(2, 'newest')
    expect(await slow).toBe('newest')
    expect(shown()).toBe('newest')
  })

  it('does the same after a page showed a newer list', async () => {
    client.setQueryData(['list'], 'old')
    const slow = readNow(client, query)
    client.setQueryData(['list'], 'newer')
    answer(0, 'older')
    await asked(2)
    expect(shown()).toBe('newer')
    answer(1, 'newest')
    expect(await slow).toBe('newest')
  })

  it.each([['that was open', true], ['no page had opened', false]])('drops the list of the household that was left, one %s', async (_label, open) => {
    if (open) client.setQueryData(['list'], 'left')
    const slow = readNow(client, query)
    await client.resetQueries()
    answer(0, 'left')
    await asked(2)
    expect(shown()).toBeUndefined()
    answer(1, 'joined')
    expect(await slow).toBe('joined')
  })

  it('leaves a page that was reading meanwhile with a list read after its answer', async () => {
    client.setQueryData(['list'], 'old')
    const pageAnswers: ((value: string) => void)[] = []
    const observer = new QueryObserver(client, { queryKey: ['list'], queryFn: () => new Promise<string>((resolve) => { pageAnswers.push(resolve) }), staleTime: Infinity })
    const close = observer.subscribe(() => undefined)
    const now = readNow(client, query)
    void observer.refetch()
    await waitFor(() => expect(pageAnswers).toHaveLength(1))
    answer(0, 'older')
    expect(await now).toBe('older')
    await waitFor(() => expect(pageAnswers).toHaveLength(2))
    pageAnswers[0]!('stopped')
    pageAnswers[1]!('newest')
    await waitFor(() => expect(shown()).toBe('newest'))
    close()
  })

  it('gives up, with nothing sent, when the list keeps changing', async () => {
    const read = jest.fn(async () => { client.setQueryData(['list'], String(read.mock.calls.length)); return 'older' })
    await expect(readNow(client, { queryKey: ['list'], queryFn: read })).rejects.toMatchObject({ code: 'network', writeDispatchState: 'pre-dispatch' })
    expect(read).toHaveBeenCalledTimes(3)
    expect(shown()).toBe('3')
  })
})
