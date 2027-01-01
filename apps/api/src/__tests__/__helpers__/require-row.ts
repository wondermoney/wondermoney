/** Read a specific fixture or query result. A missing row must fail the test, even when it expects an undefined field. */
export function requireRow<T>(rows: readonly T[], match: ((row: T) => boolean) | number = 0): T {
  const row = typeof match === 'number' ? rows.at(match) : rows.find(match);
  if (row === undefined) {
    const target = typeof match === 'number' ? `at index ${match}` : 'matching the predicate';
    throw new Error(`Expected a row ${target} among ${rows.length} rows`);
  }
  return row;
}
