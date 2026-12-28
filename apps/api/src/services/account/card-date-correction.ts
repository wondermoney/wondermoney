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
  /** The ids, without their number (`StoredCopy.unnumberedId`), a copy already dated by the purchase may have kept. */
  redatedIds?: string[];
  row: Row;
  /** The days a copy of it may be dated, when the bank moves the day it books a row. */
  window: { from: number; to: number };
}

export interface StoredCopy<Stored> {
  day: number;
  id: string;
  /** The number in its id that tells it from identical ones: their order in the bank's list when a sync last stored or re-keyed them. */
  number?: number;
  stored: Stored;
  /** Its id without that number. */
  unnumberedId?: string;
}

/**
 * The stored copy of each sent row, for those that can be told. Both lists are in the order they were
 * sent and stored in.
 *
 * First by the id, or as one an earlier correction has dated already, which kept its id. The rest by their
 * content (`alike`): among the stored rows dated on the day the bank booked each, and only then among those
 * dated on any day of its window. A purchase the bank booked another day is so no candidate while one
 * booked that day is.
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

  // On the day the bank booked it, a purchase of that day is not told from one not corrected yet.
  const redated = Map.groupBy(copies.filter((copy) => !taken.has(copy) && copy.unnumberedId !== undefined), (copy) => `${copy.day} ${copy.unnumberedId}`);
  open = open.filter((row) => {
    if (row.purchasedOn === row.bookedOn) return true;
    const copy = (row.redatedIds ?? []).flatMap((id) => redated.get(`${row.purchasedOn} ${id}`) ?? []).find((candidate) => !taken.has(candidate) && alike(row.row, candidate.stored));
    if (!copy) return true;
    pairs.set(row.row, copy.stored);
    taken.add(copy);
    return false;
  });

  const position = listedOrder(copies);
  const candidates = new Map(open.map((row) => [row, copies.filter((copy) => !taken.has(copy) && copy.day >= row.window.from && copy.day <= row.window.to && mayMatchByContent(copy.stored) && alike(row.row, copy.stored))]));
  const onBookingDay = (row: SentRow<Row>, copy: StoredCopy<Stored>) => copy.day === row.bookedOn;
  for (const fits of [onBookingDay, () => true]) {
    const free = new Map(open.map((row) => [row, (candidates.get(row) ?? []).filter((copy) => !taken.has(copy) && fits(row, copy))]));
    for (const [row, copy] of pairGroups(free, position)) {
      pairs.set(row.row, copy.stored);
      taken.add(copy);
    }
    open = open.filter((row) => !pairs.has(row.row));
  }
  return pairs;
}

/**
 * Where each copy comes in the bank's order: the one they were stored in. Those identical but for the number
 * in their id share out the places they hold by that number, and every other copy keeps its own.
 */
function listedOrder<Stored>(copies: StoredCopy<Stored>[]): Map<StoredCopy<Stored>, number> {
  const place = new Map(copies.map((copy, index) => [copy, index]));
  for (const group of Map.groupBy(copies, (copy) => copy.unnumberedId ?? copy.id).values()) {
    const places = group.map((copy) => place.get(copy) ?? 0);
    [...group].sort((a, b) => (a.number ?? 0) - (b.number ?? 0)).forEach((copy, index) => place.set(copy, places[index] ?? 0));
  }
  return place;
}

/** The pairs of each group of rows and copies that `free` links, where there are as many of one as of the other. */
function pairGroups<Row, Stored>(free: Map<SentRow<Row>, StoredCopy<Stored>[]>, position: Map<StoredCopy<Stored>, number>): [SentRow<Row>, StoredCopy<Stored>][] {
  const wantedBy = new Map<StoredCopy<Stored>, SentRow<Row>[]>();
  for (const [row, copies] of free) {
    for (const copy of copies) {
      const wanting = wantedBy.get(copy);
      if (wanting) wanting.push(row); else wantedBy.set(copy, [row]);
    }
  }
  const pairs: [SentRow<Row>, StoredCopy<Stored>][] = [];
  const grouped = new Set<SentRow<Row>>();
  for (const start of free.keys()) {
    if (grouped.has(start)) continue;
    // Every row and copy linked to the first one, through any number of others.
    const rows = new Set([start]);
    const group = new Set<StoredCopy<Stored>>();
    for (const row of rows) {
      for (const copy of free.get(row) ?? []) {
        if (group.has(copy)) continue;
        group.add(copy);
        for (const other of wantedBy.get(copy) ?? []) rows.add(other);
      }
    }
    for (const row of rows) grouped.add(row);
    if (rows.size !== group.size) continue;
    const inOrder = [...free.keys()].filter((row) => rows.has(row));
    // Copies stored on one day were stored in the bank's order, which lists the newest first or last.
    // Which one, the days it booked them on say, when they differ.
    const first = inOrder[0]; const last = inOrder.at(-1);
    const newestFirst = first?.bookedOn !== undefined && last?.bookedOn !== undefined && first.bookedOn !== last.bookedOn ? first.bookedOn > last.bookedOn : (first?.purchasedOn ?? 0) > (last?.purchasedOn ?? 0);
    // In any other order, which of them is which cannot be told.
    if (inOrder.some((row, index) => { const next = inOrder[index + 1]; return next !== undefined && (newestFirst ? next.purchasedOn > row.purchasedOn : next.purchasedOn < row.purchasedOn); })) continue;
    const byPurchase = [...inOrder].sort((a, b) => a.purchasedOn - b.purchasedOn);
    const byDay = [...group].sort((a, b) => a.day - b.day || ((position.get(a) ?? 0) - (position.get(b) ?? 0)) * (newestFirst ? -1 : 1));
    const matched = byPurchase.flatMap((row, index): [SentRow<Row>, StoredCopy<Stored>][] => { const copy = byDay[index]; return copy && free.get(row)?.includes(copy) ? [[row, copy]] : []; });
    if (matched.length === rows.size) pairs.push(...matched);
  }
  return pairs;
}
