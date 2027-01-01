import { CancelledError, type QueryClient, type QueryKey } from '@tanstack/react-query'

import { ApiError, mayHaveBeenSaved } from './errors'

/**
 * A create that got no answer. Once the list has been read after it, the person sees whether the new
 * entry is there, and may make another one. But the lost request may still arrive after that read, so
 * the next create reads the list again just before it is sent (`checkLostCreate`). A name proves nothing
 * on its own, as names may repeat: only an entry that wasn't there before the lost create counts.
 *
 * It is kept in the query cache under the feature's own key until a create is answered, the lost one is
 * found, or the feature removes it with the session.
 */
type LostCreate = Readonly<{ name: string; known: readonly number[] }>
export type NamedEntry = Readonly<{ id: number; name: string }>

/** Another create was not sent: the one without an answer has arrived since the list was last read. */
export class LostCreateArrivedError extends Error {
  constructor() {
    super('The entry whose answer was lost has arrived.')
    this.name = 'LostCreateArrivedError'
  }
}

/**
 * Reads a list with a request that begins now, to show what became of a save without an answer. It resolves
 * only with the answer to that request; `refetch()` and `fetchQuery()` also resolve, with the old data, when
 * another read replaces theirs. Without a connection it waits for one, like any read of a page.
 */
export async function readAnew<T>(queryClient: QueryClient, query: Readonly<{ queryKey: QueryKey; queryFn: () => Promise<T> }>): Promise<T> {
  await queryClient.cancelQueries({ queryKey: query.queryKey, exact: true })
  // Counted on the query, not in `queryFn`: while the read waits for a connection, the page may render and give the query its own.
  const answers = () => queryClient.getQueryState(query.queryKey)?.dataUpdateCount ?? 0
  const before = answers()
  const data = await queryClient.fetchQuery({ ...query, retry: false, staleTime: 0 })
  if (answers() === before) throw new CancelledError()
  return data
}

/** Call when a create fails with `mayHaveBeenSaved`; `before` is the list as it was when it was sent. */
export function rememberLostCreate(queryClient: QueryClient, key: QueryKey, name: string, before: readonly NamedEntry[]): void {
  // Nothing observes the entry, so the cache would drop it after a few minutes.
  queryClient.setQueryDefaults(key, { gcTime: Infinity })
  queryClient.setQueryData<LostCreate>(key, { name, known: before.map(({ id }) => id) })
}

/** Call when a create was answered: an earlier one is then no longer looked for. */
export function forgetLostCreate(queryClient: QueryClient, key: QueryKey): void {
  queryClient.removeQueries({ queryKey: key, exact: true })
}

/** Whether the lost create is in `now`. The person then sees it there, so it is told only once. */
export function foundLostCreate(queryClient: QueryClient, key: QueryKey, now: readonly NamedEntry[]): boolean {
  const lost = queryClient.getQueryData<LostCreate>(key)
  if (!lost || !now.some(({ id, name }) => name === lost.name && !lost.known.includes(id))) return false
  forgetLostCreate(queryClient, key)
  return true
}

/**
 * Call just before a create is sent. Throws `LostCreateArrivedError` when the lost one has arrived, and an
 * unsent write when the list can't be read. `read` must ask the server itself (`apiClient.read`): a query
 * would wait for the connection when there is none, or join a read that began earlier.
 */
export async function checkLostCreate(queryClient: QueryClient, key: QueryKey, read: () => Promise<readonly NamedEntry[]>): Promise<void> {
  if (!queryClient.getQueryData(key)) return
  let now: readonly NamedEntry[]
  try {
    now = await read()
  } catch (error) {
    throw mayHaveBeenSaved(error) ? new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }) : error
  }
  if (foundLostCreate(queryClient, key, now)) throw new LostCreateArrivedError()
}
