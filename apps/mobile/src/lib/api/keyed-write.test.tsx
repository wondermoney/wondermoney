import { focusManager, QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { useEffect, useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { z } from 'zod'

import { FormBar } from '@/components/ui/form-bar'
import { Sheet } from '@/components/ui/sheet'
import { createSessionOperationScope } from '@/lib/auth/session-operation-scope'
import { initMobileI18n } from '@/lib/i18n'

import { createApiClient, type HttpRequest, type HttpResponse, REQUEST_KEY_HEADER } from './client'
import { ApiError, isUnsentWrite, mayHaveBeenSaved } from './errors'
import { useKeyedWrite } from './keyed-write'
import { REQUEST_LIMIT_MS } from './request-limits'
import { keyedWriteEndpoint, readEndpoint, writeEndpoint } from './runtime-schema'
import { maybeSaved, type SaveCheck, useSaveCheck } from './use-save-check'

jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))

const add = keyedWriteEndpoint({ method: 'POST', path: '/v1/loan', schema: z.object({ saved: z.boolean() }) })
const edit = writeEndpoint({ method: 'PATCH', path: '/v1/loan/1', schema: z.object({ saved: z.boolean() }) })
const list = readEndpoint({ method: 'GET', path: '/v1/loan', schema: z.array(z.string()) })

const saved: HttpResponse = { status: 200, body: { saved: true } }
const refused = (status: number, code: string): HttpResponse => ({ status, body: { error: 'Refused', code } })
const inProgress = refused(409, 'request_key_in_progress')
const reused = refused(422, 'request_key_reused')
const lost = () => Promise.reject(new TypeError('The network connection was lost.'))

/** The real client, with a server that answers a save as `answer` says and lists `there`. */
const server = (answer: (request: HttpRequest, nth: number) => Promise<HttpResponse>) => {
  const sent: { key?: string; body: unknown }[] = []
  const state = { there: [] as string[], listFails: false, listStatus: 200, lists: 0 }
  const client = createApiClient({
    transport: {
      request: async (request) => {
        if (request.method === 'GET') {
          state.lists += 1
          if (state.listFails) throw new TypeError('The network connection was lost.')
          return { status: state.listStatus, body: state.there }
        }
        sent.push({ key: request.headers[REQUEST_KEY_HEADER], body: request.body })
        return answer(request, sent.length)
      },
    },
    operationScope: createSessionOperationScope(),
    authRecovery: {
      getTokenSnapshot: async () => ({ status: 'available', snapshot: { accessToken: 'token', tokenGeneration: 0 } }),
      refreshAfterUnauthorized: async () => ({ status: 'unavailable' }),
      recoverTrustedUnauthorized: async () => ({ status: 'auth-session' }),
    },
  })
  return { client, sent, state, keys: () => sent.map(({ key }) => key) }
}

const KEY = /^[A-Za-z0-9_-]{16,100}$/
const LISTS = [['loans']]

describe('a request with a key', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    expect(jest.getTimerCount()).toBe(0)
    jest.useRealTimers()
  })
  const write = (api: ReturnType<typeof server>) => (
    api.client.write(edit, { body: { name: 'Car' }, commit: () => undefined, requestKey: 'form-opened-once-0001' }).then((value) => ({ value }), (error: unknown) => ({ error }))
  )

  it('sends none for a write that has no key', async () => {
    const api = server(async () => saved)
    await api.client.write(edit, { body: {}, commit: () => undefined })
    expect(api.keys()).toEqual([undefined])
  })

  it('asks again with the same key while the first is being worked on', async () => {
    const api = server(async (_request, nth) => (nth < 3 ? inProgress : saved))
    const outcome = write(api)
    await jest.advanceTimersByTimeAsync(2_000)
    expect(await outcome).toEqual({ value: { saved: true } })
    expect(api.keys()).toEqual(Array(3).fill('form-opened-once-0001'))
  })

  it('stops asking after three times, and then nobody knows', async () => {
    const api = server(async () => inProgress)
    const outcome = write(api)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(await outcome).toEqual({ error: new ApiError('network') })
    expect(api.sent).toHaveLength(4)
  })

  it('does not take the refusal of a repeat as the answer to the first', async () => {
    const api = server(async (_request, nth) => (nth === 1 ? inProgress : refused(400, 'invalid')))
    const outcome = write(api)
    await jest.advanceTimersByTimeAsync(1_000)
    expect(await outcome).toEqual({ error: new ApiError('network') })
  })

  it('never asks past the limit of the request itself', async () => {
    // As the API does: ten seconds of waiting before each answer.
    const api = server(() => new Promise((resolve) => { setTimeout(() => resolve(inProgress), 10_000) }))
    const outcome = write(api)
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(await outcome).toEqual({ error: new ApiError('network') })
    expect(api.sent).toHaveLength(3)
    await jest.advanceTimersByTimeAsync(20_000)
    expect(api.sent).toHaveLength(3)
  })

  it('leaves no pause behind when the limit ends it', async () => {
    const api = server((_request, nth) => new Promise((resolve) => { setTimeout(() => resolve(inProgress), nth === 1 ? REQUEST_LIMIT_MS - 500 : 0) }))
    const outcome = write(api)
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(await outcome).toEqual({ error: new ApiError('network') })
    expect(api.sent).toHaveLength(1)
  })

  it('takes the 409 as any other for a request without a key', async () => {
    const api = server(async () => inProgress)
    const error = await api.client.write(edit, { body: {}, commit: () => undefined }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 409 })
    expect(api.sent).toHaveLength(1)
  })

  it('cannot be forgotten: the client alone does not take what adds something each time', async () => {
    const api = server(async () => saved)
    // @ts-expect-error `useKeyedWrite` sends it
    await api.client.write(add, { body: {}, commit: () => undefined })
    expect(add.addsEachTime).toBe(true)
  })
})

type Api = ReturnType<typeof server>
let check: SaveCheck
let errors: unknown[] = []

/** A form with what it holds in a button to change it, and the list of what is there behind it. */
function LoanForm({ api, hasCheck = true, isTappedTwice, onDone, staysOpen }: { api: Api; hasCheck?: boolean; isTappedTwice?: boolean; onDone?: () => void; staysOpen?: boolean }) {
  const [value, setValue] = useState('Car')
  const keyedWrite = useKeyedWrite()
  const saveCheck = useSaveCheck()
  useEffect(() => { check = saveCheck })
  const save = () => keyedWrite(api.client, add, { body: { name: value }, commit: () => undefined, lists: LISTS, staysOpen })
  const submit = () => {
    const sent = hasCheck ? saveCheck.watch(save, async () => (await api.client.read(list)).includes(value)) : save()
    void sent.then(() => onDone?.(), (error: unknown) => { errors.push(error) })
  }
  return <FormBar closeLabel="Close" onClose={() => setValue('Boat')} onSave={isTappedTwice ? () => { submit(); submit() } : submit} saveCheck={saveCheck} testID="form" />
}

const Screen = ({ api }: { api: Api }) => {
  useQuery({ queryKey: ['loans'], queryFn: () => api.client.read(list), retry: false })
  return null
}

const show = async (form: React.ReactElement | null, queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } }), behind: React.ReactElement | null = null) => {
  const i18n = await initMobileI18n('en')
  const page = (shown: React.ReactElement | null) => <QueryClientProvider client={queryClient}><I18nextProvider i18n={i18n}>{behind}{shown}</I18nextProvider></QueryClientProvider>
  const view = await render(page(form))
  return { queryClient, showing: async (next: React.ReactElement | null) => { await view.rerender(page(next)) } }
}
const press = async (target: ReturnType<typeof screen.getByTestId>) => { await act(async () => { fireEvent.press(target) }) }
const pressSave = () => press(screen.getByTestId('form-save'))
const change = () => press(screen.getByLabelText('Close'))
const checkNow = () => press(screen.getByRole('button', { name: 'Check now' }))

describe('the key of a form', () => {
  beforeEach(() => { errors = [] })

  it('stays with a save without an answer, and goes once that is confirmed', async () => {
    const api = server((_request, nth) => (nth < 3 ? lost() : Promise.resolve(saved)))
    await show(<LoanForm api={api} />)
    await pressSave()
    await checkNow()
    expect(screen.getByText("We didn't find it")).toBeTruthy()
    await pressSave()
    await checkNow()
    await pressSave()
    await pressSave()
    const [first, second, third, next] = api.keys()
    expect(first).toMatch(KEY)
    expect([second, third]).toEqual([first, first])
    expect(next).toMatch(KEY)
    expect(next).not.toBe(first)
  })

  it.each([
    ['a lost connection', lost],
    ['a 500', () => Promise.resolve(refused(500, 'internal_error'))],
    ['a proxy without an answer', () => Promise.resolve(refused(504, 'timeout'))],
  ])('stays after %s', async (_name, fails) => {
    const api = server((_request, nth) => (nth === 1 ? fails() : Promise.resolve(saved)))
    await show(<LoanForm api={api} />)
    await pressSave()
    await checkNow()
    await pressSave()
    expect(api.sent).toHaveLength(2)
    expect(api.keys()[1]).toBe(api.keys()[0])
  })

  it('goes with a refusal of the first try', async () => {
    const api = server(async (_request, nth) => (nth === 1 ? refused(400, 'invalid') : saved))
    await show(<LoanForm api={api} />)
    await pressSave()
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })

  it('stays with a refusal of a repeat, which says nothing about the first try', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(nth === 2 ? refused(429, 'rate_limited') : saved)))
    await show(<LoanForm api={api} />)
    await pressSave()
    await checkNow()
    await pressSave()
    // The form shows the refusal itself.
    expect(errors[1]).toMatchObject({ status: 429 })
    expect(check.status).toBe('none')
    await change()
    await pressSave()
    expect(new Set(api.keys()).size).toBe(1)
    expect(api.sent[2]!.body).toEqual({ name: 'Boat' })
  })

  it('goes when the check found the save: the next one is a second entry, as the notice says', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    api.state.there = ['Car']
    await show(<LoanForm api={api} />)
    await pressSave()
    await checkNow()
    expect(screen.getByText("It's already there")).toBeTruthy()
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })

  it('goes with a save changed since: refused when the first one arrived, and only then a new key', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(nth === 2 ? reused : saved)))
    await show(<LoanForm api={api} />)
    await pressSave()
    await change()
    await pressSave()
    // Nothing is sent before the server was read.
    expect(api.sent).toHaveLength(1)
    await checkNow()
    await pressSave()
    expect(api.keys()[1]).toBe(api.keys()[0])
    expect(screen.getByText("It's already there")).toBeTruthy()
    expect(mayHaveBeenSaved(errors[1])).toBe(true)
    // What was changed is not saved, so closing must ask.
    expect(check).toMatchObject({ status: 'found', isUnsaved: true, blocksSave: false })
    expect(maybeSaved(check)).toBe(false)

    await pressSave()
    expect(api.keys()[2]).not.toBe(api.keys()[0])
    expect(api.sent[2]!.body).toEqual({ name: 'Boat' })
  })

  it('is used once for a double tap', async () => {
    let answer: (response: HttpResponse) => void = () => undefined
    const api = server(() => new Promise((resolve) => { answer = resolve }))
    const onDone = jest.fn()
    await show(<LoanForm api={api} hasCheck={false} isTappedTwice onDone={onDone} />)
    await pressSave()
    expect(api.sent).toHaveLength(1)
    await act(async () => { answer(saved) })
    // Both are told that it is saved.
    expect(onDone).toHaveBeenCalledTimes(2)
    await pressSave()
    expect(api.sent).toHaveLength(2)
  })

  it('stays while the app is in the background', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    await show(<LoanForm api={api} />, undefined, <Screen api={api} />)
    await pressSave()
    // What the app does with its state (`query-client.ts`); the queries on screen are read again.
    await act(async () => { focusManager.setFocused(false) })
    await act(async () => { focusManager.setFocused(true) })
    await checkNow()
    await pressSave()
    expect(api.sent).toHaveLength(2)
    expect(new Set(api.keys()).size).toBe(1)
    focusManager.setFocused(undefined)
  })

  it('is another one in a form without a check, which has no way to send the save again', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    await show(<LoanForm api={api} hasCheck={false} />)
    await pressSave()
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })
})

describe('a form without a check that stays open after a server error', () => {
  beforeEach(() => { errors = [] })
  const failedOnce = (second: HttpResponse = saved) => server(async (_request, nth) => (nth === 1 ? refused(500, 'internal_error') : nth === 2 ? second : saved))

  it('sends the same save with the same key', async () => {
    const api = failedOnce()
    await show(<LoanForm api={api} hasCheck={false} staysOpen />, undefined, <Screen api={api} />)
    await pressSave()
    await pressSave()
    await pressSave()
    const [first, second, third] = api.keys()
    expect(second).toBe(first)
    expect(third).not.toBe(first)
  })

  it('stays with a refusal of the repeat', async () => {
    const api = failedOnce(refused(429, 'rate_limited'))
    await show(<LoanForm api={api} hasCheck={false} staysOpen />, undefined, <Screen api={api} />)
    await pressSave()
    await pressSave()
    await pressSave()
    expect(api.sent).toHaveLength(3)
    expect(new Set(api.keys()).size).toBe(1)
  })

  it('reads the lists before a changed one, and hears when the first arrived', async () => {
    const api = failedOnce(reused)
    await show(<LoanForm api={api} hasCheck={false} staysOpen />, undefined, <Screen api={api} />)
    await pressSave()
    await change()
    const before = api.state.lists
    await pressSave()
    expect(api.state.lists).toBe(before + 1)
    expect(api.keys()[1]).toBe(api.keys()[0])
    // As for any lost answer: the form has the person look first.
    expect(errors[1]).toEqual(new ApiError('network'))
    await pressSave()
    expect(api.keys()[2]).not.toBe(api.keys()[0])
  })

  it('adds another one once the lists showed the first', async () => {
    const api = failedOnce()
    const { queryClient } = await show(<LoanForm api={api} hasCheck={false} staysOpen />, undefined, <Screen api={api} />)
    await pressSave()
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['loans'] }) })
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })
})

/** A form over a list that tells whether the save arrived. */
function LoanFormUntilSeen({ api, epochId = 1 }: { api: Api; epochId?: number }) {
  const [value, setValue] = useState('Car')
  const keyedWrite = useKeyedWrite()
  const queryClient = useQueryClient()
  const shown = () => queryClient.getQueryData<string[]>(['loans'])
  const lookFor = () => {
    const before = shown()
    return () => before !== undefined && !before.includes(value) && shown()?.includes(value) === true
  }
  const submit = () => {
    void keyedWrite(api.client, add, { body: { name: value }, commit: () => undefined, lists: LISTS, untilSeen: { epochId, lookFor } })
      .catch((error: unknown) => { errors.push(error) })
  }
  return <FormBar closeLabel="Close" onClose={() => setValue('Boat')} onSave={submit} testID="form" />
}

describe('a form whose list tells whether the save arrived', () => {
  beforeEach(() => { errors = [] })
  const lostOnce = (second: HttpResponse = saved) => server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(nth === 2 ? second : saved)))
  const readList = (queryClient: QueryClient) => act(async () => { await queryClient.invalidateQueries({ queryKey: ['loans'] }) })

  it('keeps the key when the list was read without it, and goes once it shows', async () => {
    const api = server((_request, nth) => (nth < 3 ? lost() : Promise.resolve(saved)))
    const { queryClient } = await show(<LoanFormUntilSeen api={api} />, undefined, <Screen api={api} />)
    await pressSave()
    await readList(queryClient)
    await pressSave()
    api.state.there = ['Car']
    await readList(queryClient)
    await pressSave()
    const [first, second, third] = api.keys()
    expect(second).toBe(first)
    expect(third).not.toBe(first)
  })

  it('reads the list before a changed one, and keeps the key although the first shows now: nobody had seen it', async () => {
    const api = lostOnce(reused)
    await show(<LoanFormUntilSeen api={api} />, undefined, <Screen api={api} />)
    await pressSave()
    await change()
    api.state.there = ['Car']
    const before = api.state.lists
    await pressSave()
    expect(api.state.lists).toBe(before + 1)
    expect(api.keys()[1]).toBe(api.keys()[0])
    expect(errors[1]).toEqual(new ApiError('network'))
    await pressSave()
    expect(api.keys()[2]).not.toBe(api.keys()[0])
  })

  it('sends no changed one while the list cannot be read', async () => {
    const api = lostOnce()
    await show(<LoanFormUntilSeen api={api} />, undefined, <Screen api={api} />)
    await pressSave()
    await change()
    api.state.listFails = true
    await pressSave()
    expect(api.sent).toHaveLength(1)
    expect(isUnsentWrite(errors[1])).toBe(true)
    api.state.listFails = false
    await pressSave()
    expect(api.keys()[1]).toBe(api.keys()[0])
  })

  it('keeps the key for a page opened again in the same session, and for no other', async () => {
    const api = server(() => lost())
    const { queryClient, showing } = await show(<LoanFormUntilSeen api={api} key="1" />)
    await pressSave()
    await showing(<LoanFormUntilSeen api={api} key="2" />)
    await pressSave()
    await showing(<LoanFormUntilSeen api={api} epochId={2} key="3" />)
    await pressSave()
    await act(async () => { queryClient.clear() })
    await showing(<LoanFormUntilSeen api={api} epochId={2} key="4" />)
    await pressSave()
    const [first, second, third, fourth] = api.keys()
    expect(second).toBe(first)
    expect(new Set([first, third, fourth]).size).toBe(3)
  })
})

describe('the same form opened again', () => {
  beforeEach(() => { errors = [] })

  it('adds a second entry with its own key once the lists were read', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    const { queryClient, showing } = await show(<LoanForm api={api} key="1" />, undefined, <Screen api={api} />)
    await pressSave()
    await showing(null)
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['loans'] }) })
    await showing(<LoanForm api={api} key="2" />)
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
    expect(errors).toHaveLength(1)
  })

  it('has the person check first when they were not, and says that nothing of this is saved', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    const { showing } = await show(<LoanForm api={api} key="1" />, undefined, <Screen api={api} />)
    await pressSave()
    await showing(null)
    await showing(<LoanForm api={api} key="2" />)
    await pressSave()
    expect(api.sent).toHaveLength(1)
    expect(check).toMatchObject({ status: 'needed', isUnsaved: true })
    expect(maybeSaved(check)).toBe(false)

    await checkNow()
    expect(check.isUnsaved).toBeUndefined()
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })

  it('reads them itself without a check, and sends nothing while they cannot be read', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    const { showing } = await show(<LoanForm api={api} hasCheck={false} key="1" />, undefined, <Screen api={api} />)
    await pressSave()
    await showing(null)
    await showing(<LoanForm api={api} hasCheck={false} key="2" />)
    api.state.listFails = true
    await pressSave()
    expect(api.sent).toHaveLength(1)
    expect(isUnsentWrite(errors[1])).toBe(true)

    api.state.listFails = false
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
    expect(api.sent).toHaveLength(2)
  })

  it('does not wait for a list that the server refuses', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    const { showing } = await show(<LoanForm api={api} hasCheck={false} key="1" />, undefined, <Screen api={api} />)
    await pressSave()
    await showing(null)
    await showing(<LoanForm api={api} hasCheck={false} key="2" />)
    api.state.listStatus = 403
    await pressSave()
    expect(api.sent).toHaveLength(2)
    expect(new Set(api.keys()).size).toBe(2)
  })

  it('does not take the key of a save that was still on its way when it closed', async () => {
    let fail: () => void = () => undefined
    const api = server((_request, nth) => (nth === 1 ? new Promise((_resolve, reject) => { fail = () => reject(new TypeError('lost')) }) : Promise.resolve(saved)))
    const { showing } = await show(<LoanForm api={api} key="1" />)
    await pressSave()
    await showing(null)
    await showing(<LoanForm api={api} key="2" />)
    await act(async () => fail())
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })

  it('starts anew in a sheet that stays mounted while it is closed', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    const sheet = (visible: boolean) => <LoanFormInSheet api={api} visible={visible} />
    const { showing } = await show(sheet(true))
    await pressSave()
    await checkNow()
    await showing(sheet(false))
    await showing(sheet(true))
    await pressSave()
    expect(api.sent).toHaveLength(2)
    expect(new Set(api.keys()).size).toBe(2)
  })

  it('is a new start after the system ended the app', async () => {
    const api = server((_request, nth) => (nth === 1 ? lost() : Promise.resolve(saved)))
    const first = await show(<LoanForm api={api} key="1" />)
    await pressSave()
    await first.showing(null)
    // Nothing is kept on the device: a new process has a new cache, and reads the lists first.
    await first.showing(null)
    await show(<LoanForm api={api} key="2" />)
    await pressSave()
    expect(new Set(api.keys()).size).toBe(2)
  })
})

function LoanFormInSheet({ api, visible }: { api: Api; visible: boolean }) {
  const keyedWrite = useKeyedWrite()
  const saveCheck = useSaveCheck()
  const submit = () => void saveCheck.watch(
    () => keyedWrite(api.client, add, { body: { name: 'Car' }, commit: () => undefined, lists: LISTS }),
    async () => (await api.client.read(list)).includes('Car'),
  ).catch(() => undefined)
  return (
    <Sheet onClose={() => undefined} title="Add" visible={visible}>
      <FormBar closeLabel="Close" onClose={() => undefined} onSave={submit} saveCheck={saveCheck} testID="form" />
    </Sheet>
  )
}

describe('what closing a form asks', () => {
  // The forms that ask before they close count on this (`maybeSaved`).
  it.each([
    ['none', false], ['needed', true], ['checking', true], ['failed', true], ['found', true], ['missing', false],
  ] as const)('is as before for a check that says %s, unless it is about an earlier save', (status, expected) => {
    expect(maybeSaved({ status })).toBe(expected)
    expect(maybeSaved({ status, isUnsaved: undefined })).toBe(expected)
    expect(maybeSaved({ status, isUnsaved: true })).toBe(false)
  })

  it('is as before after a lost answer: the check has no word about an earlier save', async () => {
    const api = server(() => lost())
    await show(<LoanForm api={api} />)
    await pressSave()
    expect(check).not.toHaveProperty('isUnsaved')
    expect(maybeSaved(check)).toBe(true)
    expect(mayHaveBeenSaved(errors[0])).toBe(true)
  })
})
