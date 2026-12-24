import type { EntityManager } from '@mikro-orm/postgresql';

import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import type { Account } from '@entity/Account';
import type { RecurringSeries } from '@entity/RecurringSeries';
import { Transaction } from '@entity/Transaction';
import { balanceExcludesPending } from '@service/transaction/balance-chain.service';
import { daysSince, PENDING_LOOKBACK_DAYS } from '@service/transaction/pending-expiry.service';
import { DEFAULT_DATE_WINDOW_DAYS, namedInText, namesAgree } from '@service/transaction/pending-posted-match.service';
import { bankMerchantNameOf, bankSettlementAmountOf } from '@service/transaction/pending-reconciliation.service';
import { onlyPosted } from '@service/transaction/transaction-status';
import { roundMoney } from '@utils/money';

import { getNextCadenceDate } from './recurring-next-date';
import { matchWindowDays } from './recurring-schedule';
import type { PaidRecurringOccurrence } from './recurring-schedule.service';

const DAY_MS = 86_400_000;

interface PendingBill {
  payment: PaidRecurringOccurrence;
  row: Transaction;
  series: RecurringSeries;
}

/** A booked charge that can settle a pending bill; the lower, the surer. */
interface Settlement {
  amountDifference: number;
  key: number;
  linked: boolean;
}

/**
 * The pending payments of `occurrences` that still have to come off their account's balance, each at
 * the bank's amount: a person's edit counts part of a payment, but the bank takes all of it.
 *
 * Only those the balance is known to leave out; any doubt counts the bill as paid, since taking off
 * money that has already gone is the worse mistake. So a pending payment is dropped when:
 *
 * - its account's balance is not known to be a booked figure (`balanceExcludesPending`);
 * - it is older than a sync looks back (`PENDING_LOOKBACK_DAYS`), when nothing says it is still open;
 * - a booked charge of the same bill is on the account, whether synced or imported. Usually the
 *   booked charge replaces its pending row (`pending-posted-match.service.ts`), but one too far off in
 *   amount or date is stored next to it, and so is an imported one.
 *
 * Each booked charge settles one pending payment, so two bills at one merchant each keep their own.
 */
export async function loadUnsettledPendingBills(
  em: EntityManager,
  { accounts, occurrences, series, tenantKey, today }: { accounts: readonly Account[]; occurrences: readonly PaidRecurringOccurrence[]; series: readonly RecurringSeries[]; tenantKey: number; today: Date },
): Promise<PaidRecurringOccurrence[]> {
  const accountKeys = new Set(accounts.filter((account) => balanceExcludesPending(account)).map((account) => account.accountKey));
  const open = occurrences.filter(({ accountKey, date, pending }) => pending && accountKey !== null && accountKeys.has(accountKey) && daysSince(date, today) <= PENDING_LOOKBACK_DAYS);
  if (open.length === 0) return [];

  // The tenant is explicit, and the accounts are the ones the caller may see. A hidden row still
  // moved the balance.
  const scope = { accountKey: { accountKey: { $in: [...new Set(open.map(({ accountKey }) => accountKey!))] } }, deletedAt: null, tenantKey: { tenantKey } };
  const options = { filters: { [HIDDEN_FILTER]: false }, populate: ['transactionMerchantKey'] } as const;
  const since = new Date(Math.min(...open.map(({ date }) => dayOf(date))) - DEFAULT_DATE_WINDOW_DAYS * DAY_MS);
  const [rows, booked] = await Promise.all([
    em.find(Transaction, { ...scope, transactionKey: { $in: open.map(({ transactionKey }) => transactionKey!) } }, options),
    em.find(Transaction, onlyPosted({ ...scope, transactionDate: { $gte: since } }), options),
  ]);

  const rowByKey = new Map(rows.map((row) => [row.transactionKey, row]));
  const seriesByKey = new Map(series.map((item) => [item.recurringSeriesKey, item]));
  const bills = open.flatMap((payment): PendingBill[] => {
    const row = rowByKey.get(payment.transactionKey!);
    const item = seriesByKey.get(payment.seriesKey);
    return row && item ? [{ payment, row, series: item }] : [];
  });
  const seriesOf = new Map(occurrences.flatMap(({ seriesKey, transactionKey }) => (transactionKey === null ? [] : [[transactionKey, seriesKey] as const])));
  const settled = assignSettlements(bills.map((bill) => settlementsOf(bill, booked, seriesOf)));
  return bills.filter((_bill, index) => !settled.has(index)).map(({ payment, row }) => ({
    ...payment,
    accountAmount: payment.accountAmount === null ? null : Math.abs(bankSettlementAmountOf(row)),
  }));
}

/** How far apart two charges are, at the amounts the bank gave. */
function amountDifference(pending: Transaction, booked: Transaction): number {
  return roundMoney(Math.abs(bankSettlementAmountOf(pending) - bankSettlementAmountOf(booked)), 2);
}

/**
 * The indexes of the bills some booked charge settles, each charge used once.
 *
 * As many bills as possible are settled (an earlier choice moves to its next charge when a later bill
 * has no other), and when there are fewer charges than bills the surest pairs win.
 */
function assignSettlements(candidates: Settlement[][]): Set<number> {
  const billOf = new Map<number, number>();
  const settle = (bill: number, tried: Set<number>): boolean => candidates[bill]!.some(({ key }) => {
    if (tried.has(key)) return false;
    tried.add(key);
    const holder = billOf.get(key);
    if (holder !== undefined && !settle(holder, tried)) return false;
    billOf.set(key, bill);
    return true;
  });
  const surestFirst = candidates
    .flatMap(([surest], bill) => (surest ? [{ bill, surest }] : []))
    .sort((left, right) => bySurest(left.surest, right.surest));
  for (const { bill } of surestFirst) settle(bill, new Set());
  return new Set(billOf.values());
}

function bySurest(left: Settlement, right: Settlement): number {
  return Number(right.linked) - Number(left.linked) || left.amountDifference - right.amountDifference;
}

function dayOf(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Every name a row goes by, the bank's included when a rule or a person renamed it. */
function namesOf(row: Transaction): (null | string | undefined)[] {
  return [bankMerchantNameOf(row), row.transactionMerchantKey?.name, row.description, row.descriptionDirty];
}

/**
 * Whether a booked charge looks like the pending one: a name in common, a merchant named inside the
 * other's bank text (a statement line), or the same amount whatever the names, since a statement can
 * name the payee in its own way.
 */
function sameCharge(pending: Transaction, booked: Transaction): boolean {
  if (amountDifference(pending, booked) === 0) return true;
  const names = [namesOf(pending), namesOf(booked)] as const;
  return namesAgree(...names)
    || namedInText(bankMerchantNameOf(pending), names[1])
    || namedInText(bankMerchantNameOf(booked), names[0]);
}

/**
 * The booked charges that can settle `bill`, surest first: on its account, until its next cycle. A
 * bank can date the booked version before the pending one, so they count from as many days earlier as
 * the sync's own match allows, but less than half a cycle: that would be the last cycle's charge.
 */
function settlementsOf({ row, series }: PendingBill, booked: readonly Transaction[], seriesOf: ReadonlyMap<number, number>): Settlement[] {
  const from = dayOf(row.transactionDate!) - Math.min(DEFAULT_DATE_WINDOW_DAYS, matchWindowDays(series.cadence)) * DAY_MS;
  const until = dayOf(getNextCadenceDate(row.transactionDate!, series.cadence, row.transactionDate!.getUTCDate()));
  return booked
    .flatMap((charge): Settlement[] => {
      const day = dayOf(charge.transactionDate!);
      if (charge.accountKey?.accountKey !== row.accountKey?.accountKey || bankSettlementAmountOf(charge) >= 0 || day < from || day >= until) return [];
      const linkedTo = seriesOf.get(charge.transactionKey);
      const linked = linkedTo === series.recurringSeriesKey;
      // A charge known to be another bill's settles that one.
      if (!linked && (linkedTo !== undefined || !sameCharge(row, charge))) return [];
      return [{ amountDifference: amountDifference(row, charge), key: charge.transactionKey, linked }];
    })
    .sort(bySurest);
}
