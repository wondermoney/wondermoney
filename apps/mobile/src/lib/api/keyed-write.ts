import { type Query, type QueryClient, type QueryKey, useQueryClient } from '@tanstack/react-query'
import { uuid } from 'expo'
import { useRef } from 'react'

import type { ApiClient, WriteOptions } from './client'
import { ApiError, isRequestKeyReused, mayHaveBeenSaved } from './errors'
import type { KeyedWriteEndpoint, WriteEndpoint } from './runtime-schema'

/** A save without an answer, as the form's save check gets it with the error (`lostSaveOf`). */
export type LostSave = Readonly<{
  /** The earlier save did arrive: the API refused a changed one sent with its key. */
  hasArrived?: boolean
  /** What was to be saved now was not: this is about an earlier save. */
  isUnsaved?: boolean
  /** The form will say what was found, and may send the save again. */
  hold: () => void
  /** The server was read: the save is there, or it isn't. */
  checked: (isThere: boolean) => void
  /** The form closed: what it sends from now on is another entry. */
  end: () => void
}>

type KeptSave = { content: string; key?: string; isChecked: boolean; isHeld: boolean }

/** A save without an answer that the lists on screen may not show yet. */
type UnreadSave = { lists: readonly QueryKey[]; before: WeakMap<Query, Query['state']>; hasCheck: boolean }

type KeyedWriteOptions = Readonly<{
  /** Key prefixes of the queries that show what was added. */
  lists: readonly QueryKey[]
  /**
   * The form has no save check and stays open after a server error, saying that it was not saved. Sent
   * again before the lists were read, it is the same save: nobody can have seen the first one there.
   */
  staysOpen?: boolean
}>

// Beside the error and not on it, so that no report of the error can hold a key.
const lostSaves = new WeakMap<object, LostSave>()

export const lostSaveOf = (error: unknown): LostSave | undefined => (
  typeof error === 'object' && error !== null ? lostSaves.get(error) : undefined
)

/** By the query cache, as it outlives the form, and by the path, which names the goal, loan or group. */
const unreadSaves = new WeakMap<QueryClient, Map<string, UnreadSave>>()

function unreadOf(queryClient: QueryClient): Map<string, UnreadSave> {
  let unread = unreadSaves.get(queryClient)
  if (!unread) {
    unread = new Map()
    unreadSaves.set(queryClient, unread)
  }
  return unread
}

const queriesOf = (queryClient: QueryClient, lists: readonly QueryKey[], type: 'active' | 'all') => (
  lists.flatMap((queryKey) => queryClient.getQueryCache().findAll({ queryKey, type }))
)

/** An answer without the list: the server would give the same one again, so nothing waits for it. */
const isRefusedRead = (error: unknown) => error instanceof ApiError && (error.code === 'invalid-response' || (error.code === 'http' && !mayHaveBeenSaved(error)))

const unreadSave = (queryClient: QueryClient, lists: readonly QueryKey[]): UnreadSave => ({
  lists,
  before: new WeakMap(queriesOf(queryClient, lists, 'all').map((query) => [query, query.state])),
  hasCheck: false,
})

/** Whether the lists on screen were read since. One that is not on screen is read when it opens. */
const wasRead = (queryClient: QueryClient, { before, lists }: UnreadSave) => (
  queriesOf(queryClient, lists, 'active').every((query) => {
    const { dataUpdateCount = 0, errorUpdateCount = 0 } = before.get(query) ?? {}
    return query.state.dataUpdateCount > dataUpdateCount
      || (query.state.errorUpdateCount > errorUpdateCount && isRefusedRead(query.state.error))
  })
)

/**
 * Sends a request that adds something each time it is sent (`keyedWriteEndpoint`): a transaction, a
 * goal, a loan's fee. Each save has an `Idempotency-Key`, so the API makes it once however often it
 * arrives. The key lives in memory only.
 *
 * - It is made when the save is first sent, and is done with once the save is confirmed or refused.
 * - After a lost answer it is kept for as long as a form holds on to the save (`useSaveCheck`) and
 *   the server has been read without finding it. A refusal of the repeat does not tell what became
 *   of the first one, so that keeps the key too.
 * - Changed since, the save goes with the kept key. The API refuses it if the first one did arrive:
 *   the save check then says that it is there, and the next save gets a key of its own.
 * - A form that stays open after a server error (`staysOpen`) keeps it until the lists were read.
 * - Anything else is a new entry with a new key: the form was closed and opened again, or it has no
 *   way to send a lost save again. First the lists on screen must have been read since the lost
 *   answer. A form with a save check has the person look; for the others they are read here.
 * - The same request made twice at once (a double tap) is sent once.
 */
export function useKeyedWrite() {
  const queryClient = useQueryClient()
  const kept = useRef(new Map<string, KeptSave>())
  const sending = useRef(new Map<string, Promise<unknown>>())

  const unanswered = (path: string, save: KeptSave, error: ApiError, about: Pick<LostSave, 'hasArrived' | 'isUnsaved'> = {}) => {
    const drop = () => { if (kept.current.get(path) === save) kept.current.delete(path) }
    const unread = unreadOf(queryClient).get(path)
    lostSaves.set(error, {
      ...about,
      hold: () => {
        save.isHeld = true
        if (unread) unread.hasCheck = true
      },
      checked: (isThere) => {
        save.isChecked = true
        if (unreadOf(queryClient).get(path) === unread) unreadOf(queryClient).delete(path)
        if (isThere) drop()
      },
      end: drop,
    })
    return error
  }

  const send = async <Value>(apiClient: ApiClient, endpoint: KeyedWriteEndpoint<Value>, path: string, content: string, { lists, staysOpen, ...options }: WriteOptions<Value> & KeyedWriteOptions): Promise<Value> => {
    const unread = unreadOf(queryClient)
    const readLists = async (since: UnreadSave) => {
      await Promise.all(lists.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      if (!wasRead(queryClient, since)) throw new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' })
    }
    let save = kept.current.get(path)
    if (save && !save.isHeld) {
      const lostSave = unread.get(path)
      if (staysOpen && lostSave && !wasRead(queryClient, lostSave)) {
        if (save.content !== content) await readLists(lostSave)
        save.isChecked = true
      } else {
        kept.current.delete(path)
        save = undefined
      }
    }
    const earlier = save ? undefined : unread.get(path)
    if (earlier && !wasRead(queryClient, earlier)) {
      if (earlier.hasCheck) {
        save = { content, isChecked: false, isHeld: false }
        kept.current.set(path, save)
      } else {
        await readLists(earlier)
      }
    }
    if (save && !save.isChecked) throw unanswered(path, save, new ApiError('network'), { isUnsaved: true })

    const key = save?.key ?? uuid.v4()
    try {
      // Here the endpoint has its key.
      const value = await apiClient.write(endpoint as unknown as WriteEndpoint<Value>, { ...options, requestKey: key })
      kept.current.delete(path)
      unread.delete(path)
      return value
    } catch (error: unknown) {
      if (isRequestKeyReused(error)) {
        kept.current.delete(path)
        unread.delete(path)
        throw unanswered(path, { content, isChecked: true, isHeld: false }, new ApiError('network'), { hasArrived: true, isUnsaved: true })
      }
      if (error instanceof ApiError && mayHaveBeenSaved(error)) {
        const lost: KeptSave = { content, key, isChecked: false, isHeld: false }
        kept.current.set(path, lost)
        unread.set(path, unreadSave(queryClient, lists))
        unanswered(path, lost, error)
      } else if (!save?.key) {
        // Refused at the first try. A repeat stays what it was.
        kept.current.delete(path)
        unread.delete(path)
      }
      throw error
    }
  }

  return <Value>(
    apiClient: ApiClient,
    endpoint: KeyedWriteEndpoint<Value>,
    options: Omit<WriteOptions<Value>, 'requestKey'> & KeyedWriteOptions,
  ): Promise<Value> => {
    const path = endpoint.path.split('?')[0]!
    const content = `${path} ${JSON.stringify(options.body)}`
    const current = sending.current.get(content)
    if (current) return current as Promise<Value>
    const request = send(apiClient, endpoint, path, content, options).finally(() => { sending.current.delete(content) })
    sending.current.set(content, request)
    return request
  }
}
