import { currencyDecimals } from '@wondermoney/shared';

import { toCalendarDate, utcDayNumber } from '@service/account/credit-card-cycle';

import { normalizeInstallmentStem, parseInstallmentMarker } from './installment-description';
import { addMonthsClamped, startOfUtcDay } from './installment-schedule';
import { chargeTolerance, comparedDecimals, totalInCents } from './installment-split';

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
      const cluster = clusters.find((members) => canJoin(members, rowsOfAmount) && members.every((member) => rowsOfAmount.every((row) => isRounding(member, row, decimals))));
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

/**
 * Whether the rounding of one split can explain the difference between two rows (`chargeTolerance`). A
 * split leaves over less than a smallest amount per installment and adds it to the last one, so in a
 * currency without decimals the last row may be that much higher, and any others a yen apart.
 */
function isRounding(a: MarkedRow, b: MarkedRow, decimals: number): boolean {
  const compared = comparedDecimals(decimals);
  const [low, high] = a.amount <= b.amount ? [a, b] : [b, a];
  const remainder = high.installmentNumber === high.installmentCount ? high.installmentCount - 1 : 0;
  return cents(high.amount, compared) - cents(low.amount, compared)
    <= chargeTolerance({ decimals: compared, installmentAmount: low.amount, installmentCount: low.installmentCount, remainder });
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
  const last = rows.find((candidate) => candidate.installmentNumber === count);
  const regular = rows.filter((candidate) => candidate.installmentNumber !== count);
  const installmentCents = modalCents((regular.length > 0 ? regular : rows).map((candidate) => cents(candidate.amount, decimals)));
  const totalCents = last && regular.length > 0 ? installmentCents * (count - 1) + cents(last.amount, decimals) : installmentCents * count;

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
