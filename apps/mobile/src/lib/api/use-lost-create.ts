import { useQuery, useQueryClient } from '@tanstack/react-query'

import { ApiError, mayHaveBeenSaved } from './errors'

/** A create that was sent and never answered: until the list has been read, nobody knows whether it was made. */
export type LostCreate<Payload> = Readonly<{ payload: Readonly<Payload> }>

/** By name, a create whose answer was lost, with the ids that don't count as its arrival: those the person was shown, and those made since. */
type AwaitedCreate = Readonly<{ name: string; known: readonly number[] }>

/** What a create without an answer sent, or one with the same name, has appeared since the list was last read. Nothing was sent. */
export class LostCreateArrivedError extends Error {
  constructor() {
    super('The create whose answer was lost has arrived.')
    this.name = 'LostCreateArrivedError'
  }
}

type Options<List> = Readonly<{
  /** Where the lost create is kept for the session. It holds `null` once the list was read. */
  blockedKey: readonly unknown[]
  /** The list the person looks at, which a read here fills. */
  listKey: readonly unknown[]
  /** Asks the server for that list. */
  read: () => Promise<List>
  items: (list: List) => readonly Readonly<{ id: number; name: string }>[]
}>

/**
 * Keeps a lost answer from making two of the same thing, for a form that adds to a list by name.
 * The API can't tell a repeated create from a second one, so:
 *
 * 1. after a create without an answer nothing can be created until the list has been read
 *    (`checkList`), where the person sees whether it is there;
 * 2. its request can still arrive after that, so the next create reads the list once more before it
 *    is sent (`beforeCreate`) and stops when one with that name has appeared.
 *
 * Reads go straight to the server: a cached list, one asked for before the create was lost, or one
 * that waits for a connection would say nothing about it.
 */
export function useLostCreate<Payload extends Readonly<{ name: string }>, List>({ blockedKey, items, listKey, read }: Options<List>) {
  const queryClient = useQueryClient()
  const blocked = useQuery<LostCreate<Payload> | null>({ queryKey: blockedKey, queryFn: () => Promise.resolve(null), enabled: false, gcTime: Infinity })
  const awaitedKey = [...blockedKey, 'awaited']

  const getBlocked = () => queryClient.getQueryData<LostCreate<Payload> | null>(blockedKey) ?? null
  const getAwaited = () => queryClient.getQueryData<readonly AwaitedCreate[]>(awaitedKey) ?? []
  const readList = async () => {
    const list = await read()
    await queryClient.cancelQueries({ queryKey: listKey, exact: true })
    queryClient.setQueryData(listKey, list)
    return items(list)
  }
  /** Nothing observes these, so they would be forgotten after the cache's usual minutes. */
  const keep = (key: readonly unknown[], value: unknown) => {
    queryClient.setQueryDefaults(key, { gcTime: Infinity })
    queryClient.setQueryData(key, value)
  }

  return {
    /** Nothing can be created while this is set. */
    blocked: blocked.data ?? null,
    isBlocked: () => getBlocked() !== null,
    /** The create got no answer. */
    lose: (payload: Readonly<Payload>) => keep(blockedKey, Object.freeze({ payload })),
    /** Reads the list for the person to look at, and lifts the block. It stays when the list can't be read. */
    checkList: async () => {
      const lost = getBlocked()
      const known = (await readList()).map(({ id }) => id)
      // Another create can have been lost, or another page can have read the list, while this was on its way.
      if (lost === null || getBlocked() !== lost) return
      keep(awaitedKey, [...getAwaited(), { name: lost.payload.name, known }])
      keep(blockedKey, null)
    },
    /** Throws when nothing may be sent: the lost one has appeared, or the list can't be read. */
    beforeCreate: async () => {
      const awaited = getAwaited()
      if (awaited.length === 0) return
      let list
      try {
        list = await readList()
      } catch (error) {
        // Only the reading failed: nothing has been sent.
        throw mayHaveBeenSaved(error) ? new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }) : error
      }
      const arrived = (lost: AwaitedCreate) => list.some(({ id, name }) => name === lost.name && !lost.known.includes(id))
      if (!awaited.some(arrived)) return
      // The person is told and can look: from here on only a further one counts.
      const known = list.map(({ id }) => id)
      keep(awaitedKey, awaited.map(({ name }) => ({ name, known })))
      throw new LostCreateArrivedError()
    },
    /** A create was answered, so this one is not the lost one. */
    created: (id: number) => {
      const awaited = getAwaited()
      if (awaited.length > 0) keep(awaitedKey, awaited.map(({ name, known }) => ({ name, known: [...known, id] })))
    },
  }
}
