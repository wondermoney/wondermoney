/** A row the bank sent, as {@link pairCertain} compares it. Days are UTC midnights in milliseconds. */
export interface SentRow<Row> {
  /** The day the bank booked it: the date its copy was stored with before the account was a card. */
  bookedOn?: number;
  /** The id it is stored under today. */
  id: string;
  /** Whether it may have no stored copy yet, being too recent for the last sync to have seen it booked. */
  maybeNew?: boolean;
  /** The day of the purchase. */
  purchasedOn: number;
  row: Row;
  /** The days a copy of it may be dated, when the bank moves the day it books a row. */
  window: { from: number; to: number };
}

export interface StoredCopy<Stored> { day: number; id: string; stored: Stored }

/**
 * The stored copy of each sent row, for those that can be told. Both lists are in the order they were
 * sent and stored in.
 *
 * First by the id. The rest by their content (`alike`), and only when a sent row and a stored one are
 * each other's single candidate: dated on the day the bank booked it, or else on any day of its window.
 *
 * Purchases alike in shop and amount that fit the same stored rows are paired in date order when there
 * are as many of one as of the other. Each sent row has a copy among those it fits, so equal numbers
 * leave no copy over that is another purchase's. That holds only for rows an earlier sync stored, so one
 * that may be new (`maybeNew`) is paired by its id alone and counts for nothing here: it would make up for
 * a stored purchase the bank no longer lists, and move every one between them. Otherwise they are all left
 * out: a wrong pair would move one purchase's notes to another's date, and a missing one leaves a date as
 * it is.
 */
export function pairCertain<Row, Stored>(
  sent: SentRow<Row>[],
  copies: StoredCopy<Stored>[],
  alike: (row: Row, stored: Stored) => boolean,
  mayMatchByContent: (stored: Stored) => boolean,
): Map<Row, Stored> {
  const pairs = new Map<Row, Stored>();
  const byId = new Map(copies.map((copy) => [copy.id, copy]));
  const taken = new Set<StoredCopy<Stored>>();
  let open: SentRow<Row>[] = [];
  for (const row of sent) {
    const copy = byId.get(row.id);
    if (!copy) { if (!row.maybeNew) open.push(row); continue; }
    // An id the bank has given to another transaction names neither.
    taken.add(copy);
    if (alike(row.row, copy.stored)) pairs.set(row.row, copy.stored);
  }

  const candidates = new Map(open.map((row) => [row, copies.filter((copy) => !taken.has(copy) && copy.day >= row.window.from && copy.day <= row.window.to && mayMatchByContent(copy.stored) && alike(row.row, copy.stored))]));
  const onBookingDay = (row: SentRow<Row>, copy: StoredCopy<Stored>) => copy.day === row.bookedOn;
  for (const fits of [onBookingDay, () => true]) {
    const wantedBy = new Map<StoredCopy<Stored>, number>();
    const free = new Map(open.map((row) => [row, (candidates.get(row) ?? []).filter((copy) => !taken.has(copy) && fits(row, copy))]));
    for (const copy of [...free.values()].flat()) wantedBy.set(copy, (wantedBy.get(copy) ?? 0) + 1);
    for (const [row, [copy, ...others]] of free) {
      if (!copy || others.length > 0 || wantedBy.get(copy) !== 1) continue;
      pairs.set(row.row, copy.stored);
      taken.add(copy);
    }
    open = open.filter((row) => !pairs.has(row.row));
  }

  const position = new Map(copies.map((copy, index) => [copy, index]));
  const wantedBy = new Map<StoredCopy<Stored>, SentRow<Row>[]>();
  for (const row of open) {
    for (const copy of candidates.get(row) ?? []) {
      if (taken.has(copy)) continue;
      const wanting = wantedBy.get(copy);
      if (wanting) wanting.push(row); else wantedBy.set(copy, [row]);
    }
  }
  while (open.length > 0) {
    // Every row and copy linked to the first one, through any number of others.
    const rows = new Set(open.slice(0, 1));
    const group = new Set<StoredCopy<Stored>>();
    for (const row of rows) {
      for (const copy of candidates.get(row) ?? []) {
        if (taken.has(copy) || group.has(copy)) continue;
        group.add(copy);
        for (const other of wantedBy.get(copy) ?? []) rows.add(other);
      }
    }
    const inOrder = open.filter((row) => rows.has(row));
    open = open.filter((row) => !rows.has(row));
    if (rows.size !== group.size) continue;
    // Copies stored on one day were stored in the bank's order, which lists the newest first or last.
    const newestFirst = (inOrder[0]?.purchasedOn ?? 0) > (inOrder.at(-1)?.purchasedOn ?? 0);
    // In any other order, which of them is which cannot be told.
    if (inOrder.some((row, index) => { const next = inOrder[index + 1]; return next !== undefined && (newestFirst ? next.purchasedOn > row.purchasedOn : next.purchasedOn < row.purchasedOn); })) continue;
    const byPurchase = [...inOrder].sort((a, b) => a.purchasedOn - b.purchasedOn);
    const byDay = [...group].sort((a, b) => a.day - b.day || ((position.get(a) ?? 0) - (position.get(b) ?? 0)) * (newestFirst ? -1 : 1));
    const matched = byPurchase.flatMap((row, index) => { const copy = byDay[index]; return copy && candidates.get(row)?.includes(copy) ? [{ copy, row }] : []; });
    if (matched.length === rows.size) for (const { copy, row } of matched) pairs.set(row.row, copy.stored);
  }
  return pairs;
}
