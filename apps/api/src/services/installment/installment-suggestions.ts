import { currencyDecimals } from '@wondermoney/shared';

import { toCalendarDate, utcDayNumber } from '@service/account/credit-card-cycle';

import { normalizeInstallmentStem, parseInstallmentMarker } from './installment-description';
import { addMonthsClamped, startOfUtcDay } from './installment-schedule';
import { comparedDecimals, totalInCents } from './installment-split';

/**
 * Suggested installment plans, from posted rows whose descriptions carry an "n/N" marker.
 *
 * Only a suggestion: nothing here writes, and a plan exists only once the user accepts one. Rows
 * are grouped by account, purchase name (the description without the marker, folded) and count;
 * inside a group, rows of one purchase share an amount (the last installment may differ by the
 * rounding), and a number appears once per purchase, so two identical purchases stay apart. A bare
 * `n/N` with no keyword can be a calendar date, so it takes two agreeing rows to suggest a plan.
 */

export interface InstallmentSuggestion {
  accountKey: number;
  description: string;
  installmentAmount: number;
  installmentCount: number;
  key: string;
  purchaseDate: string;
  totalAmount: number;
  transactions: { amount: number; description: string; installmentNumber: number; transactionDate: string; transactionKey: number }[];
}

export interface SuggestionTransaction {
  accountKey: number;
  /** Signed, in the account's currency: a charge is negative. */
  amount: number;
  /** The account's currency code, whose decimals the plan's amounts have; two decimals when absent. */
  currency?: string;
  description: string;
  transactionDate: Date;
  transactionKey: number;
}

interface MarkedRow {
  amount: number;
  description: string;
  explicit: boolean;
  installmentCount: number;
  installmentNumber: number;
  stem: string;
  transactionDate: Date;
  transactionKey: number;
}

const cents = (amount: number, decimals: number) => totalInCents(amount, decimals);

export function buildInstallmentSuggestions(transactions: readonly SuggestionTransaction[]): InstallmentSuggestion[] {
  const groups = new Map<string, { accountKey: number; decimals: number; rows: MarkedRow[] }>();
  for (const transaction of transactions) {
    if (!(transaction.amount < 0)) continue;
    const marker = parseInstallmentMarker(transaction.description);
    if (!marker) continue;
    const groupKey = `${transaction.accountKey}|${normalizeInstallmentStem(marker.stem)}|${marker.installmentCount}`;
    const group = groups.get(groupKey) ?? { accountKey: transaction.accountKey, decimals: currencyDecimals(transaction.currency ?? ''), rows: [] };
    group.rows.push({
      amount: -transaction.amount,
      description: transaction.description,
      explicit: marker.explicit,
      installmentCount: marker.installmentCount,
      installmentNumber: marker.installmentNumber,
      stem: marker.stem,
      transactionDate: transaction.transactionDate,
      transactionKey: transaction.transactionKey,
    });
    groups.set(groupKey, group);
  }

  const suggestions: InstallmentSuggestion[] = [];
  for (const { accountKey, decimals, rows } of groups.values()) {
    const ordered = rows.toSorted(byDate);
    // Rows of one amount first, so a near amount posted earlier never takes the place of an equal one.
    const equal: MarkedRow[][] = [];
    for (const row of ordered) {
      const cluster = equal.find((members) => canJoin(members, [row]) && members.every((member) => cents(member.amount, decimals) === cents(row.amount, decimals)));
      if (cluster) cluster.push(row);
      else equal.push([row]);
    }
    const clusters: MarkedRow[][] = [];
    for (const rowsOfAmount of equal) {
      const cluster = clusters.find((members) => canJoin(members, rowsOfAmount) && fitsOneSplit([...members, ...rowsOfAmount], decimals));
      if (cluster) cluster.push(...rowsOfAmount);
      else clusters.push(rowsOfAmount);
    }
    for (const cluster of clusters) {
      if (cluster.length < 2 && !cluster.some((member) => member.explicit)) continue;
      suggestions.push(suggestionFor(accountKey, cluster.toSorted(byDate), decimals));
    }
  }
  return suggestions.sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || a.key.localeCompare(b.key));
}

const byDate = (a: MarkedRow, b: MarkedRow) =>
  a.transactionDate.getTime() - b.transactionDate.getTime() || a.installmentNumber - b.installmentNumber || a.transactionKey - b.transactionKey;

/** An installment number appears once per purchase. */
const canJoin = (members: MarkedRow[], rows: MarkedRow[]) =>
  !members.some((member) => rows.some((row) => row.installmentNumber === member.installmentNumber));

/** The installments a bank puts the rounding of a split on: the first or the last. */
const isEnd = (row: MarkedRow) => row.installmentNumber === 1 || row.installmentNumber === row.installmentCount;

const spread = (amounts: number[]) => Math.max(...amounts) - Math.min(...amounts);

/** How far from its month a bank may post an installment: less than half a month, so its month is still the nearest. */
const MAX_DAYS_OFF = 15;

/** Whether `rows` are all dated one day, as some banks do, or about as many months apart as their numbers. */
function datesFitOnePurchase(rows: MarkedRow[]): boolean {
  const day = (row: MarkedRow) => utcDayNumber(row.transactionDate);
  if (new Set(rows.map(day)).size === 1) return true;
  return rows.every((from) => rows.every((to) => {
    if (to.installmentNumber <= from.installmentNumber) return true;
    const expected = addMonthsClamped(startOfUtcDay(from.transactionDate), to.installmentNumber - from.installmentNumber);
    return Math.abs(day(to) - utcDayNumber(expected)) <= MAX_DAYS_OFF;
  }));
}

/**
 * Whether the rounding of one split can explain the differences between `rows`. With decimals any two
 * may be a cent per installment apart. In a currency without them that would be whole yen, so the
 * installments may be a yen apart, except one: the first or the last, which takes what the split
 * leaves over or lacks, always less than a yen per installment, and only when the dates fit one
 * purchase: another purchase at the shop can be as many yen away.
 */
function fitsOneSplit(rows: MarkedRow[], decimals: number): boolean {
  const compared = comparedDecimals(decimals);
  const amountsOf = (some: MarkedRow[]) => some.map((row) => cents(row.amount, compared));
  const count = rows[0]?.installmentCount ?? 0;
  if (compared > 0) return spread(amountsOf(rows)) <= count;
  if (spread(amountsOf(rows)) <= 1) return true;
  return spread(amountsOf(rows)) < count && datesFitOnePurchase(rows) && rows.some((end) => isEnd(end) && spread(amountsOf(rows.filter((row) => row !== end))) <= 1);
}

/** The most common amount in cents, the smallest on a tie. */
function modalCents(values: number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

function suggestionFor(accountKey: number, rows: MarkedRow[], decimals: number): InstallmentSuggestion {
  const [first] = rows;
  if (!first) throw new Error('A suggestion needs at least one row');
  const count = first.installmentCount;
  // The bank can put a larger remainder at either end of a yen plan. Use the middle
  // installments to estimate a regular payment once there are any.
  const hasMiddle = rows.some((candidate) => !isEnd(candidate));
  const regular = rows.filter((candidate) => candidate.installmentNumber !== count && !(decimals === 0 && hasMiddle && isEnd(candidate)));
  const installmentCents = modalCents((regular.length > 0 ? regular : rows).map((candidate) => cents(candidate.amount, decimals)));

  // Whole units can also be spread across the plan, one per installment. Count every
  // posted amount there. Currencies with decimals keep their final-installment adjustment.
  const posted = decimals === 0 ? rows : rows.filter((candidate) => candidate.installmentNumber === count);
  const totalCents = posted.reduce((sum, candidate) => sum + cents(candidate.amount, decimals), installmentCents * (count - posted.length));

  // A bank that dates every installment on the purchase day says so by giving them one date.
  const sameDay = rows.length > 1 && rows.every((candidate) => utcDayNumber(candidate.transactionDate) === utcDayNumber(first.transactionDate));
  const purchaseDate = sameDay ? startOfUtcDay(first.transactionDate) : addMonthsClamped(startOfUtcDay(first.transactionDate), -(first.installmentNumber - 1));

  const unit = 10 ** decimals;
  return {
    accountKey,
    description: first.stem || first.description,
    installmentAmount: installmentCents / unit,
    installmentCount: count,
    key: `${accountKey}:${first.transactionKey}`,
    purchaseDate: toCalendarDate(purchaseDate),
    totalAmount: totalCents / unit,
    transactions: rows
      .toSorted((a, b) => a.installmentNumber - b.installmentNumber)
      .map((candidate) => ({
        amount: candidate.amount,
        description: candidate.description,
        installmentNumber: candidate.installmentNumber,
        transactionDate: toCalendarDate(candidate.transactionDate),
        transactionKey: candidate.transactionKey,
      })),
  };
}
