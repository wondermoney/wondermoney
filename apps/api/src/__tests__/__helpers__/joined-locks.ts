/**
 * Finds a row lock that takes more rows than the one it is for: `for update` in a select with a join,
 * without an `of` that names its own table alone, locks the joined rows as well. A currency, a built-in category or a household locked
 * that way holds up everyone who writes a row that points at it, in every household. MikroORM joins
 * for a `populate`, but also for a filter, a `where` or an `orderBy` that reaches a required relation,
 * and those show only in the SQL of a request. `useTestDatabase` asks this of every query of its tests.
 */
export function locksJoinedRows(sql: string): boolean {
  if (!/\bfor (?:(?:no key )?update|(?:key )?share)\b/i.test(sql) || !/\bjoin\b/i.test(sql)) return false;
  let rest = sql.replaceAll(/'(?:[^']|'')*'/g, "''");
  // From the inside out, so that each select is judged by its own joins.
  for (let inner = /\(([^()]*)\)/.exec(rest); inner; inner = /\(([^()]*)\)/.exec(rest)) {
    if (locksWithJoin(inner[1] ?? '')) return true;
    rest = rest.slice(0, inner.index) + ' ' + rest.slice(inner.index + inner[0].length);
  }
  return locksWithJoin(rest);
}

function locksWithJoin(select: string): boolean {
  if (!/\bjoin\b/i.test(select)) return false;
  const lock = /\bfor (?:(?:no key )?update|(?:key )?share)\b(?:\s+of\s+([\w"]+(?:\s*,\s*[\w"]+)*))?/i.exec(select);
  if (!lock) return false;
  const of = lock[1];
  // Beside an outer join MikroORM names every table it joins itself: `of "g0", "g1"`. A list written by hand is meant.
  return !of || (of.includes('"') && of.includes(','));
}
