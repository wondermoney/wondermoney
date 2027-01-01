import { type QueryKey, useQuery, useQueryClient } from '@tanstack/react-query'

import { checkLostCreate, isWatchingLostCreates, type NamedEntry, noteAnsweredCreate, readAnew, readNow, rememberLostCreate } from './lost-create'

type Options<Payload, List> = Readonly<{
  /** Under the epoch, where the create without an answer is kept: `null` once the list was read. */
  blockedKey: QueryKey
  /** The list the person looks at. */
  listKey: QueryKey
  read: () => Promise<List>
  entries: (list: List) => readonly NamedEntry[]
  /** What the new entry will be called in the list. */
  nameOf: (payload: Payload) => string
}>

/** For a form that only creates: blocks it after a create without an answer, as `lost-create.ts` describes. */
export function useLostCreate<Payload, List>({ blockedKey, entries, listKey, nameOf, read }: Options<Payload, List>) {
  const queryClient = useQueryClient()
  const { data } = useQuery<Readonly<{ payload: Payload }> | null>({ queryKey: blockedKey, queryFn: () => Promise.resolve(null), enabled: false, gcTime: Infinity })
  const lostKey = [...blockedKey, 'lost']
  const list = { queryKey: listKey, queryFn: read }
  const getBlocked = () => queryClient.getQueryData<Readonly<{ payload: Payload }> | null>(blockedKey) ?? null

  const release = async (reading: () => Promise<List>) => {
    const blocked = getBlocked()
    const answer = await reading()
    // Another page can have read the list, and another create can have been lost, while this was on its way.
    if (blocked !== null && getBlocked() === blocked) {
      rememberLostCreate(queryClient, lostKey, nameOf(blocked.payload), entries(answer))
      queryClient.setQueryData(blockedKey, null)
    }
    return answer
  }

  return {
    /** Nothing can be created while this is set. */
    blocked: data ?? null,
    getBlocked,
    isBlocked: () => getBlocked() !== null,
    /** A lost create may still arrive, so one that is answered should say which entry it made. */
    isWatching: () => isWatchingLostCreates(queryClient, lostKey),
    /** The create got no answer. */
    block: (payload: Payload) => { queryClient.setQueryData(blockedKey, Object.freeze({ payload })) },
    /** For the form: lifts the block once the list was read. Rejects, and leaves the block, when it can't be read. */
    checkList: () => release(() => readNow(queryClient, list)),
    /** The same for the page of the list, which shows that it is being read and waits for a connection. */
    reviewList: () => release(() => readAnew(queryClient, list)),
    beforeCreate: () => checkLostCreate(queryClient, lostKey, async () => entries(await readNow(queryClient, list))),
    answered: (id: number) => noteAnsweredCreate(queryClient, lostKey, id),
  }
}
