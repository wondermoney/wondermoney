/** What a file's row, or the payment or trade stored for one, says. */
export interface NumberedFacts {
  /** Each amount it may have been given with. */
  amounts: readonly string[];
  /** `YYYY-MM-DD`. */
  day: string;
  /** The small number it has in its file (`isSmallNumber`). */
  number: string;
}

/** Days a bank may take to book a payment. Past them, the same name or amount is the next month's. */
const BOOKING_DAYS = 14;
/** Rows it takes to show that numbers started again when each may have been changed by a booking. */
const ENOUGH_ROWS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How sure it is that a file's numbers started again; `thin`: a bank's own changes may look the same. */
export type RestartEvidence = 'clear' | 'none' | 'thin';

/**
 * Whether a file's small numbers only count its rows and started again, so that a number says
 * nothing of which stored item its row is. A bank also changes a payment under its own number, when
 * it books it: its date, amount and name, even all three. So one row that differs from what its
 * number is stored for proves nothing. It takes one of:
 *
 *   1. what is stored under one number is in the file under another, and one of the two numbers has
 *      a row in the file that shares nothing with what is stored under it: not the day, and not the
 *      name or amount within the days a booking takes. Two such rows will do when only the names and
 *      amounts differ.
 *   2. two or more numbers share nothing with what is stored under them, and none agrees.
 *
 * A bank that changed two payments whole, or one beside a new payment equal to its old self, gives
 * the same, so by itself that is `thin`: there the payment like the old one has a number of its own,
 * under which nothing is stored. It is `clear` when, in 1, the moved row's new number is itself
 * stored for something it shares nothing with. Else when no number agrees and a row is dated further
 * from what is stored under its number than a booking takes, or with three such rows, which in 1
 * must outnumber the rows that agree with their numbers.
 *
 * With `none`, the numbers are taken for the bank's own.
 */
export function restartEvidence<Row extends NumberedFacts, Stored extends NumberedFacts>(rows: readonly Row[], stored: readonly Stored[], hasSameName: (row: Row, stored: Stored) => boolean): RestartEvidence {
  const hasSameAmount = (row: Row, item: Stored) => item.amounts.some((amount) => row.amounts.includes(amount));
  const isSame = (row: Row, item: Stored) => row.day === item.day && hasSameAmount(row, item) && hasSameName(row, item);
  const isPastBooking = (row: Row, item: Stored) => Math.abs(Date.parse(row.day) - Date.parse(item.day)) > BOOKING_DAYS * DAY_MS;
  const isAlike = (row: Row, item: Stored) => !isPastBooking(row, item) && (hasSameAmount(row, item) || hasSameName(row, item));
  const isUnlike = (row: Row, item: Stored) => row.day !== item.day && !isAlike(row, item);
  const rowsUnder = Map.groupBy(rows, ({ number }) => number);
  const storedUnder = Map.groupBy(stored, ({ number }) => number);

  const agreed = new Set<Row | Stored>();
  let [unlike, pastBooking] = [0, 0];
  for (const [number, items] of storedUnder) {
    const own = rowsUnder.get(number) ?? [];
    for (const item of items) {
      const row = own.find((candidate) => !agreed.has(candidate) && isSame(candidate, item));
      if (row) agreed.add(row).add(item);
    }
    if (own.length > 0 && own.every((row) => items.every((item) => isUnlike(row, item)))) unlike++;
    if (own.length > 0 && own.every((row) => items.every((item) => isPastBooking(row, item)))) pastBooking++;
  }
  const isUnlikeAll = agreed.size === 0 && unlike >= 2;
  if (isUnlikeAll && (unlike >= ENOUGH_ROWS || pastBooking > 0)) return 'clear';

  const elsewhere = Map.groupBy(stored.filter((item) => !agreed.has(item)).flatMap((item) => item.amounts.map((amount) => ({ item, key: `${item.day}|${amount}` }))), ({ key }) => key);
  /** The rows not agreed on whose content is stored under another number, where `isOther` holds for the rows of one of the two; `onto`: of the row's own. */
  const movedRows = (isOther: (row: Row, item: Stored) => boolean, { onto = false } = {}) => rows.filter((row) => !agreed.has(row) && row.amounts.some((amount) => elsewhere.get(`${row.day}|${amount}`)?.some(({ item }) => {
    if (item.number === row.number || !isSame(row, item)) return false;
    const underRow = storedUnder.get(row.number) ?? [];
    const underItem = rowsUnder.get(item.number) ?? [];
    return (underRow.length > 0 && underRow.every((other) => isOther(row, other))) || (!onto && underItem.length > 0 && underItem.every((other) => isOther(other, item)));
  })));
  const isOther = (row: Row, item: Stored) => !isAlike(row, item);
  if (movedRows(isUnlike, { onto: true }).length > 0 || movedRows(isOther, { onto: true }).length >= 2) return 'clear';
  if (agreed.size === 0 && movedRows(isPastBooking).length > 0) return 'clear';
  const moved = movedRows(isOther).length;
  if (moved >= ENOUGH_ROWS && moved > rows.filter((row) => agreed.has(row)).length) return 'clear';
  return isUnlikeAll || moved >= 2 || movedRows(isUnlike).length > 0 ? 'thin' : 'none';
}
