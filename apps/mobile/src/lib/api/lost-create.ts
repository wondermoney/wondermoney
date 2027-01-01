import { CancelledError, type QueryClient, type QueryKey } from '@tanstack/react-query'

import { ApiError, mayHaveBeenSaved } from './errors'

/**
 * A create that got no answer. Nothing else is created until the list has been read after it, so that the
 * person sees whether the new entry is there. But the lost request may still arrive after that read, so every
 * later create reads the list again just before it is sent (`checkLostCreate`). A name proves nothing on its
 * own, as names may repeat: only an entry the person hasn't been shown counts.
 *
 * They are kept in the query cache under the feature's own key, every one of them, until the feature removes
 * the key with the session.
 */
type LostCreate = Readonly<{ name: string; known: readonly number[] }>
export type NamedEntry = Readonly<{ id: number; name: string }>

/** Another create was not sent: one without an answer has arrived since the list was last read. */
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

/** Asks the server at once and shows the answer. Without a connection it fails, where `readAnew` waits for one. */
export async function readNow<T>(queryClient: QueryClient, query: Readonly<{ queryKey: QueryKey; queryFn: () => Promise<T> }>): Promise<T> {
  const data = await query.queryFn()
  // A read that began earlier must not replace this answer.
  await queryClient.cancelQueries({ queryKey: query.queryKey, exact: true })
  queryClient.setQueryData(query.queryKey, data)
  return data
}

const lostCreates = (queryClient: QueryClient, key: QueryKey) => queryClient.getQueryData<readonly LostCreate[]>(key) ?? []
const keepLostCreates = (queryClient: QueryClient, key: QueryKey, lost: readonly LostCreate[]) => {
  // Nothing observes the entry, so the cache would drop it after a few minutes.
  queryClient.setQueryDefaults(key, { gcTime: Infinity })
  queryClient.setQueryData(key, lost)
}

/** Call when the list was read after a create that got no answer; `shown` is that list, which the person now sees. */
export function rememberLostCreate(queryClient: QueryClient, key: QueryKey, name: string, shown: readonly NamedEntry[]): void {
  keepLostCreates(queryClient, key, [...lostCreates(queryClient, key), { name, known: shown.map(({ id }) => id) }])
}

/** Call when a create was answered: the new entry is not the lost one, which may still arrive. */
export function noteAnsweredCreate(queryClient: QueryClient, key: QueryKey, id: number): void {
  const lost = lostCreates(queryClient, key)
  if (lost.length > 0) keepLostCreates(queryClient, key, lost.map(({ name, known }) => ({ name, known: [...known, id] })))
}

/**
 * Call just before a create is sent. Throws `LostCreateArrivedError` when a lost one has arrived, once for
 * each entry, as the person then sees it in the list; and an unsent write when the list can't be read.
 * `read` must ask the server itself (`readNow`): a query would wait for the connection when there is none,
 * or join a read that began earlier.
 */
export async function checkLostCreate(queryClient: QueryClient, key: QueryKey, read: () => Promise<readonly NamedEntry[]>): Promise<void> {
  const lost = lostCreates(queryClient, key)
  if (lost.length === 0) return
  let now: readonly NamedEntry[]
  try {
    now = await read()
  } catch (error) {
    throw mayHaveBeenSaved(error) ? new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }) : error
  }
  if (!lost.some(({ known, name }) => now.some((entry) => entry.name === name && !known.includes(entry.id)))) return
  const known = now.map(({ id }) => id)
  keepLostCreates(queryClient, key, lost.map(({ name }) => ({ name, known })))
  throw new LostCreateArrivedError()
}
