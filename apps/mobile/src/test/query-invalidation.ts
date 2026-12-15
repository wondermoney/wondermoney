import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * Seeds `keys` into the cache, so a test can later ask which of them a mutation invalidated,
 * whatever filter (exact key, prefix or predicate) the mutation used.
 */
export function seedQueries(client: QueryClient, keys: readonly QueryKey[]): void {
  keys.forEach((key) => client.setQueryData(key, {}))
}

/** The seeded `keys` that are now invalidated, in the order given. */
export function invalidatedKeys(client: QueryClient, keys: readonly QueryKey[]): QueryKey[] {
  return keys.filter((key) => client.getQueryState(key)?.isInvalidated === true)
}
