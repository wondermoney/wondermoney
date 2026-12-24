/**
 * `refetchOnMount` for a query that keeps its answer until something changes it: opening its
 * screen reads again only when a write made the cached answer out of date (`invalidateQueries`).
 * With `false` that screen would open on the old answer, whatever was invalidated.
 */
export const refetchOnMountWhenInvalidated = (query: { state: { isInvalidated: boolean } }): boolean => query.state.isInvalidated
