import { onlineManager, type QueryClient, QueryObserver } from '@tanstack/react-query'
import { waitFor } from '@testing-library/react-native'

import { createQueryClient } from '@/lib/query/query-client'

import { ApiError } from './errors'
import { checkLostCreate, LostCreateArrivedError, noteAnsweredCreate, readAnew, rememberLostCreate } from './lost-create'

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
