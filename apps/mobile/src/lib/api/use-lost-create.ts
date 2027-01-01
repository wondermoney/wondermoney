import { type QueryKey, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { checkLostCreate, type NamedEntry, noteAnsweredCreate, readAnew, readNow, rememberLostCreate } from './lost-create'

/** `id` tells two losses of the same details apart. `reviewed`: the page of the list has shown it since. */
type Blocked<Payload> = Readonly<{ id: number; payload: Payload; reviewed: boolean }>
let losses = 0

type Options<Payload, List> = Readonly<{
  /** Under the epoch, where the create without an answer is kept: `null` once the person goes on to another. */
  blockedKey: QueryKey
  /** The list the person looks at. */
  listKey: QueryKey
  read: () => Promise<List>
  entries: (list: List) => readonly NamedEntry[]
  /** What the new entry will be called in the list. */
  nameOf: (payload: Payload) => string
}>

/**
 * For a form that only creates: blocks it after a create without an answer, as `lost-create.ts` describes.
 * Reading the list does not lift the block, as the page can be closed, or taken away by the app lock, before
 * the answer is there. The form shows what was found, and `createAnother` lifts it when the person goes on.
 */
export function useLostCreate<Payload, List>({ blockedKey, entries, listKey, nameOf, read }: Options<Payload, List>) {
  const queryClient = useQueryClient()
  const { data } = useQuery<Blocked<Payload> | null>({ queryKey: blockedKey, queryFn: () => Promise.resolve(null), enabled: false, gcTime: Infinity })
  const lostKey = [...blockedKey, 'lost']
  const list = { queryKey: listKey, queryFn: read }
  const getBlocked = () => queryClient.getQueryData<Blocked<Payload> | null>(blockedKey) ?? null

  /** What this form read, for the create it was read for. */
  const seen = useRef<Readonly<{ id: number; entries: readonly NamedEntry[] }> | null>(null)

  return {
    /** Nothing can be created while this is set. */
    blocked: data ?? null,
    getBlocked,
    isBlocked: () => getBlocked() !== null,
    /** The create got no answer. */
    block: (payload: Payload) => { queryClient.setQueryData<Blocked<Payload>>(blockedKey, { id: losses += 1, payload, reviewed: false }) },
    /** For the form: reads the list, to show what became of the create. Rejects when it can't be read. */
    checkList: async () => {
      seen.current = null
      const blocked = getBlocked()
      const answer = await readNow(queryClient, list)
      if (blocked) seen.current = { id: blocked.id, entries: entries(answer) }
      return answer
    },
    /** The person saw what `checkList` found and goes on: lifts the block. Does nothing when that isn't known. */
    createAnother: () => {
      const blocked = getBlocked()
      if (!blocked || seen.current?.id !== blocked.id) return
      rememberLostCreate(queryClient, lostKey, nameOf(blocked.payload), seen.current.entries)
      seen.current = null
      queryClient.setQueryData(blockedKey, null)
    },
    /** For the page of the list: the list still has to be read after the create. */
    needsReview: data ? !data.reviewed : false,
    /** Reads it there, which waits for a connection. `isShown` says whether the page is still there for the answer. */
    reviewList: async (isShown: () => boolean) => {
      const blocked = getBlocked()
      const answer = await readAnew(queryClient, list)
      if (blocked && getBlocked()?.id === blocked.id && isShown()) queryClient.setQueryData<Blocked<Payload>>(blockedKey, { ...blocked, reviewed: true })
      return answer
    },
    beforeCreate: () => checkLostCreate(queryClient, lostKey, async () => entries(await readNow(queryClient, list))),
    answered: (id: number) => noteAnsweredCreate(queryClient, lostKey, id),
    /**
     * For `untilSeen` of `useKeyedWrite`: whether the list shows the entry since, so that a create sent again
     * keeps its key until then. Without a list from before, any entry of its name counts.
     */
    lookFor: (payload: Payload) => () => {
      const named = () => {
        const shown = queryClient.getQueryData<List>(listKey)
        return shown === undefined ? undefined : entries(shown).filter(({ name }) => name === nameOf(payload)).map(({ id }) => id)
      }
      const before = named()
      return () => named()?.some((id) => !before?.includes(id)) ?? false
    },
  }
}
