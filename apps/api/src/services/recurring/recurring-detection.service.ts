import { type FilterQuery, raw, type RequiredEntityData } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/app';
import { HIDDEN_FILTER, LIVE_ACCOUNT_FILTER, onLiveAccountCond } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Currency } from '@entity/Currency';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { excludeExpired } from '@service/transaction/transaction-status';
import { notTransferSql } from '@service/transaction/transaction-type-sql';
import { big, roundMoney, toNumber } from '@utils/money';

import { classifyAmountType, detectCadence, inferRecurringSeriesType, normalizeRecurringMerchant, scoreRecurringCandidate, shortestGapDays } from './recurring-detection.utils';
import { getNextExpectedAt, preferredPaymentDay, recurringLookbackStart } from './recurring-next-date';
import { expectedDateSettledBy } from './recurring-schedule';
import { loadPaidRecurringOccurrences } from './recurring-schedule.service';
import { RecurringAmountType, RecurringCadence, RecurringOccurrenceMatchStatus, RecurringSeriesSource, RecurringSeriesStatus, RecurringSeriesType } from './recurring-types';

export interface RecurringCandidate {
  accountKey?: number;
  amountType: RecurringAmountType;
  averageAmount: number;
  cadence: RecurringCadence;
  cadenceConfidence: number;
  confidenceScore: number;
  currencyKey?: number;
  displayName: string;
  expectedAmount?: number;
  expectedAmountMax?: number;
  expectedAmountMin?: number;
  firstSeenAt: Date;
  lastAmount: number;
  lastSeenAt: Date;
  nextExpectedAt?: Date;
  normalizedMerchantKey: string;
  occurrenceCount: number;
  preferredDayOfMonth: number;
  status: RecurringSeriesStatus;
  transactionKeys: number[];
  type: RecurringSeriesType;
}

interface AmountCurrencyResolution {
  amount: null | number;
  currencyKey?: number;
}

interface BuildRecurringCandidatesOptions {
  referenceDate?: Date;
}

interface HiddenPayment extends SettledPayment {
  charge: Transaction;
  link?: RecurringOccurrence;
}

/** A payment and the expected date it settles, when it is near one. */
interface SettledPayment {
  paidOn: Date;
  settledDate?: number;
}

interface TransactionLike {
  accountKey?: number | { accountKey?: number };
  appuserCurrencyKey?: null | number | { currencyKey?: number };
  appuserSettlementAmount?: null | number;
  description?: null | string;
  settlementAmount?: null | number;
  settlementCurrencyKey?: null | number | { currencyKey?: number };
  transactionDate?: Date | null;
  transactionKey: number;
  transactionMerchantKey?: null | { name?: null | string };
}

interface TransactionWithDate extends TransactionLike {
  transactionDate: Date;
}

const RECENT_DAYS_THRESHOLD = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export function buildRecurringCandidatesFromTransactions(transactions: TransactionLike[], options: BuildRecurringCandidatesOptions = {}): RecurringCandidate[] {
  const referenceDate = options.referenceDate ?? new Date();
  const grouped = new Map<string, TransactionLike[]>();

  for (const transaction of transactions) {
    const merchantLabel = getMerchantLabel(transaction);
    const normalizedMerchantKey = normalizeRecurringMerchant(merchantLabel);
    const amount = getAmount(transaction);
    if (!normalizedMerchantKey || amount === null || amount >= 0 || !hasTransactionDate(transaction) || transaction.transactionDate > referenceDate) continue;

    const existing = grouped.get(getGroupKey(transaction, normalizedMerchantKey)) ?? [];
    existing.push(transaction);
    grouped.set(getGroupKey(transaction, normalizedMerchantKey), existing);
  }

  const candidates: RecurringCandidate[] = [];

  for (const [groupKey, group] of grouped.entries()) {
    if (group.length < 3) continue;

    const datedTransactions = group.filter(hasTransactionDate);
    if (datedTransactions.length < 3) continue;

    const sorted = [...datedTransactions].sort((a, b) => a.transactionDate.getTime() - b.transactionDate.getTime());
    if (sorted.length === 0) continue;

    const firstTransaction = sorted[0];
    const lastTransaction = sorted[sorted.length - 1];
    if (!firstTransaction || !lastTransaction) continue;
    const dates = sorted.map((transaction) => transaction.transactionDate);
    const cadenceMatch = detectCadence(dates);
    if (!cadenceMatch) continue;

    const amounts = sorted.map((transaction) => Math.abs(getAmount(transaction) ?? 0));
    const amountType = classifyAmountType(amounts);
    const normalizedMerchantKey = groupKey.split('|')[0] ?? '';
    const displayName = getMerchantLabel(firstTransaction) ?? normalizedMerchantKey;
    const firstSeenAt = firstTransaction.transactionDate;
    const lastSeenAt = lastTransaction.transactionDate;
    const preferredDayOfMonth = preferredPaymentDay(dates, lastSeenAt);
    const transactionKeys = sorted.map((transaction) => transaction.transactionKey);
    const seenRecently = referenceDate.getTime() - lastSeenAt.getTime() <= RECENT_DAYS_THRESHOLD * DAY_MS;
    const confidenceScore = scoreRecurringCandidate({
      amountType,
      hasKnownCadence: true,
      hasMerchantKey: true,
      hasRecurringFriendlyCategory: false,
      occurrenceCount: sorted.length,
      seenRecently,
    });

    const firstTransactionResolution = resolveAmountCurrency(firstTransaction);
    const type = inferRecurringSeriesType(normalizedMerchantKey, cadenceMatch.cadence);
    const candidateBase = {
      accountKey: getAccountKey(firstTransaction),
      cadence: cadenceMatch.cadence,
      cadenceConfidence: cadenceMatch.confidence,
      confidenceScore,
      currencyKey: firstTransactionResolution.currencyKey,
      displayName,
      firstSeenAt,
      lastSeenAt,
      normalizedMerchantKey,
      occurrenceCount: sorted.length,
      preferredDayOfMonth,
      status: RecurringSeriesStatus.candidate,
      transactionKeys,
    };

    candidates.push({
      ...candidateBase,
      amountType,
      ...summarizeRecurringAmounts(amounts, amountType),
      nextExpectedAt: getNextExpectedAt(lastSeenAt, cadenceMatch.cadence, referenceDate, preferredDayOfMonth),
      type,
    });
  }

  return candidates;
}

/** Summarize the booked charge magnitudes at the recurring-series columns' scale. */
export async function detectRecurringCandidatesForTenant(tenantKey: number, options: BuildRecurringCandidatesOptions = {}): Promise<{ created: number; skipped: number; updated: number }> {
  return DI.em.transactional(async (em) => {
    await acquireRecurringDetectionLock(tenantKey, em);
    const referenceDate = options.referenceDate ?? new Date();
    // Bounded by a lookback window: an unbounded whole-tenant scan with four populates would
    // run synchronously inside `em.transactional` while holding the advisory lock — on the
    // request path of every transaction write. Recurrence is inferred from cadence over
    // recent history, so a lookback window loses no signal: a series whose last occurrence
    // predates the window is not "recurring" in any useful sense, and `next_expected_at`
    // is driven by the recent occurrences anyway.
    const lookbackStart = recurringLookbackStart(referenceDate);
    // A pending charge can book in place. Retracted charges and transfers cannot be bill payments.
    // Hidden charges never make a bill, but one still pays the bill it belongs to. A deleted account's
    // charges stay live, and make and pay none.
    const charges = await em.find(Transaction, excludeExpired({
      ...onLiveAccountCond(),
      deletedAt: null,
      [raw((alias: string) => `(${notTransferSql(alias)})`)]: true,
      tenantKey: getTenantRef(tenantKey, em),
      transactionDate: { $gte: lookbackStart, $lte: referenceDate },
      transferCounterpartKey: null,
    }), {
      filters: { [HIDDEN_FILTER]: false },
      orderBy: { transactionDate: 'asc' },
      populate: ['transactionMerchantKey', 'accountKey', 'settlementCurrencyKey', 'appuserCurrencyKey'],
    });
    const transactions = charges.filter((transaction) => !transaction.hidden);
    const transactionByKey = new Map(transactions.map((transaction) => [transaction.transactionKey, transaction]));
    const candidates = buildRecurringCandidatesFromTransactions(transactions, { referenceDate });
    // The charges read above settle which accounts count. An account deleted since then must not hide
    // its series here: it would get a second one.
    const evenIfDeletedSince = { filters: { [LIVE_ACCOUNT_FILTER]: false } };
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      const existing = await em.findOne(RecurringSeries, {
        accountKey: getAccountRefOrNull(candidate.accountKey, em),
        currencyKey: getCurrencyRefOrNull(candidate.currencyKey, em),
        deletedAt: null,
        normalizedMerchantKey: candidate.normalizedMerchantKey,
        tenantKey: getTenantRef(tenantKey, em),
      }, evenIfDeletedSince);
      if (existing?.status === RecurringSeriesStatus.dismissed) { skipped += 1; continue; }

      const series = existing ?? em.create(RecurringSeries, { tenantKey: getTenantRef(tenantKey, em) }, { partial: true });
      const isDetectorOwnedUpdate = !existing || (existing.status === RecurringSeriesStatus.candidate && existing.source !== RecurringSeriesSource.user_created);
      if (!existing) {
        created += 1;
        series.source = RecurringSeriesSource.detected;
        series.status = RecurringSeriesStatus.candidate;
      } else {
        updated += 1;
        series.status = existing.status;
      }

      const firstTx = transactionByKey.get(candidate.transactionKeys[0] ?? -1);
      const resolution = firstTx ? resolveAmountCurrency(firstTx) : { amount: null };
      if (isDetectorOwnedUpdate) {
        Object.assign(series, {
          amountType: candidate.amountType,
          averageAmount: candidate.averageAmount,
          cadence: candidate.cadence,
          cadenceConfidence: candidate.cadenceConfidence,
          confidenceScore: candidate.confidenceScore,
          displayName: candidate.displayName,
          expectedAmount: candidate.expectedAmount,
          expectedAmountMax: candidate.expectedAmountMax,
          expectedAmountMin: candidate.expectedAmountMin,
          firstSeenAt: candidate.firstSeenAt,
          lastAmount: candidate.lastAmount,
          lastSeenAt: candidate.lastSeenAt,
          nextExpectedAt: candidate.nextExpectedAt,
          normalizedMerchantKey: candidate.normalizedMerchantKey,
          occurrenceCount: candidate.occurrenceCount,
          type: candidate.type,
        });
        if (resolution.currencyKey !== undefined) series.currencyKey = getCurrencyRef(resolution.currencyKey, em);
        if (candidate.accountKey !== undefined) series.accountKey = getAccountRef(candidate.accountKey, em);
      } else {
        series.lastSeenAt = candidate.lastSeenAt;
        series.occurrenceCount = candidate.occurrenceCount;
        series.confidenceScore = candidate.confidenceScore;
        series.cadenceConfidence = candidate.cadenceConfidence;
        series.nextExpectedAt = getNextExpectedAt(
          candidate.lastSeenAt,
          resolveRecurringCadence(series.cadence, candidate.cadence),
          referenceDate,
          candidate.preferredDayOfMonth,
        );
      }

      if (!existing) {
        // New series cannot have occurrences before flush, so skip existence checks here.
        for (const transactionKey of candidate.transactionKeys) {
          const transaction = transactionByKey.get(transactionKey);
          if (!transaction?.transactionDate) continue;
          addPayment(em, series, transaction);
        }
      } else {
        const existingOccurrences = await em.find(RecurringOccurrence, {
          deletedAt: null,
          recurringSeriesKey: series,
          transactionKey: candidate.transactionKeys,
        } as FilterQuery<RecurringOccurrence>, evenIfDeletedSince);
        const existingOccurrenceKeys = new Set(existingOccurrences.map((occurrence) => occurrence.transactionKey?.transactionKey ?? occurrence.transactionKey));

        for (const transactionKey of candidate.transactionKeys) {
          const transaction = transactionByKey.get(transactionKey);
          if (!transaction?.transactionDate) continue;
          if (existingOccurrenceKeys.has(transactionKey)) continue;
          addPayment(em, series, transaction);
        }
      }
      em.persist(series);
    }
    await linkHiddenPayments(em, tenantKey, charges.filter((transaction) => transaction.hidden), referenceDate);

    await em.execute(
      'update "tenant" set "recurring_detection_last_run_at" = ? where "tenant_key" = ?',
      [referenceDate, tenantKey],
    );
    await em.flush();
    return { created, skipped, updated };
  });
}

function addPayment(em: EntityManager, series: RecurringSeries, transaction: Transaction): void {
  const { amount, currencyKey } = resolveAmountCurrency(transaction);
  em.persist(em.create(RecurringOccurrence, {
    amount: Math.abs(amount ?? 0) || undefined,
    currencyKey: currencyKey !== undefined ? getCurrencyRef(currencyKey, em) : undefined,
    matchStatus: RecurringOccurrenceMatchStatus.matched,
    occurrenceDate: transaction.transactionDate,
    recurringSeriesKey: series,
    transactionKey: transaction,
  } as RequiredEntityData<RecurringOccurrence>));
}

/**
 * Link each hidden charge to the known bill it pays, as a charge hidden after it was linked already
 * is: hiding changes what lists and reports show, not what was paid. A charge near none of the
 * bill's expected dates is left alone. So is the hidden copy of a payment kept twice, one that
 * settles the date another payment does, sooner than the bill repeats; a visible payment that comes later takes its place.
 */
async function linkHiddenPayments(em: EntityManager, tenantKey: number, charges: Transaction[], referenceDate: Date): Promise<void> {
  const chargesByGroup = Map.groupBy(
    charges.filter((charge) => hasTransactionDate(charge) && (getAmount(charge) ?? 0) < 0),
    (charge) => getGroupKey(charge, normalizeRecurringMerchant(getMerchantLabel(charge))),
  );
  if (chargesByGroup.size === 0) return;
  await em.flush();
  const known = await em.find(RecurringSeries, {
    deletedAt: null,
    status: { $ne: RecurringSeriesStatus.dismissed },
    tenantKey: getTenantRef(tenantKey, em),
  });
  const groupOf = (series: RecurringSeries) => [series.normalizedMerchantKey, series.accountKey?.accountKey ?? '', series.currencyKey?.currencyKey ?? ''].join('|');
  const bills = known.filter((series) => chargesByGroup.has(groupOf(series)));
  if (bills.length === 0) return;

  const linked = await em.find(RecurringOccurrence, { recurringSeriesKey: { $in: bills }, transactionKey: { $in: charges } }, { filters: false });
  const linkOf = new Map(linked.map((occurrence) => [occurrence.transactionKey?.transactionKey, occurrence]));
  const payments = await loadPaidRecurringOccurrences(em, bills, { from: recurringLookbackStart(referenceDate), to: referenceDate });
  for (const series of bills) {
    const settles = (date: Date) => expectedDateSettledBy(series, date)?.getTime();
    // Two payments of a drifting bill can be nearest to one date: only a copy is also closer than the bill repeats.
    const isCopyOf = (one: HiddenPayment, other: SettledPayment) =>
      one.settledDate === other.settledDate && Math.round(Math.abs(one.paidOn.getTime() - other.paidOn.getTime()) / DAY_MS) < shortestGapDays(series.cadence);
    const others: SettledPayment[] = payments
      .filter((payment) => payment.seriesKey === series.recurringSeriesKey && !linkOf.has(payment.transactionKey ?? undefined))
      .map((payment) => ({ paidOn: payment.date, settledDate: settles(payment.date) }));
    const hidden = (chargesByGroup.get(groupOf(series)) ?? []).flatMap((charge): HiddenPayment[] =>
      charge.transactionDate ? [{ charge, link: linkOf.get(charge.transactionKey), paidOn: charge.transactionDate, settledDate: settles(charge.transactionDate) }] : []);
    const kept = hidden.filter((payment) => {
      const { link, settledDate } = payment;
      if (!link || link.deletedAt) return false;
      if (link.matchStatus !== RecurringOccurrenceMatchStatus.matched || settledDate === undefined || !others.some((other) => isCopyOf(payment, other))) return true;
      // Not a soft delete: a bill holds one row per charge, and this one may pay it again.
      em.remove(link);
      return false;
    });
    others.push(...kept);
    for (const payment of hidden) {
      if (payment.link || payment.settledDate === undefined || others.some((other) => isCopyOf(payment, other)) || (series.firstSeenAt && payment.paidOn < series.firstSeenAt)) continue;
      addPayment(em, series, payment.charge);
      others.push(payment);
    }
  }
}

function summarizeRecurringAmounts(amounts: readonly number[], amountType: RecurringAmountType) {
  const total = amounts.reduce((sum, amount) => sum.plus(amount), big(0));
  const averageAmount = toNumber(total.div(amounts.length));
  const lastAmount = roundMoney(amounts.at(-1));
  if (amountType === RecurringAmountType.fixed) {
    return { averageAmount, expectedAmount: lastAmount, lastAmount };
  }
  return {
    averageAmount,
    expectedAmountMax: roundMoney(Math.max(...amounts)),
    expectedAmountMin: roundMoney(Math.min(...amounts)),
    lastAmount,
  };
}

/*
 * Serialises detection runs for one household until the run's transaction ends. `em.execute`
 * runs on the transaction's own connection; `em.getConnection().execute()` took the lock on a
 * separate pooled connection in autocommit, where it was released the moment it was granted, so
 * two overlapping runs each created the same series.
 */
async function acquireRecurringDetectionLock(tenantKey: number, em: EntityManager) {
  await em.execute('select pg_advisory_xact_lock(?)', [tenantKey]);
}

function getAccountKey(transaction?: TransactionLike): number | undefined {
  const accountKey = transaction?.accountKey;
  return typeof accountKey === 'number' ? accountKey : accountKey?.accountKey;
}

function getAccountRef(accountKey: number, em = DI.em) {
  return em.getReference(Account, { accountKey } as unknown as Account);
}

function getAccountRefOrNull(accountKey: number | undefined, em = DI.em): null | ReturnType<typeof getAccountRef> {
  if (!accountKey) return null;
  return getAccountRef(accountKey, em);
}

function getAmount(transaction: TransactionLike): null | number {
  const amount = resolveAmountCurrency(transaction).amount;
  if (amount === null) return null;
  return amount;
}

function getCurrencyRef(currencyKey: number, em = DI.em) {
  return em.getReference(Currency, { currencyKey } as unknown as Currency);
}

function getCurrencyRefOrNull(currencyKey: number | undefined, em = DI.em): null | ReturnType<typeof getCurrencyRef> {
  if (currencyKey === undefined) return null;
  return getCurrencyRef(currencyKey, em);
}

function getGroupKey(transaction: TransactionLike, normalizedMerchantKey: string): string {
  const resolution = resolveAmountCurrency(transaction);
  return [normalizedMerchantKey, getAccountKey(transaction) ?? '', resolution.currencyKey ?? ''].join('|');
}

function getMerchantLabel(transaction: TransactionLike): string | undefined {
  const description = transaction.description?.trim();
  if (description) return description;
  const merchantName = transaction.transactionMerchantKey?.name?.trim();
  return merchantName || undefined;
}

function getResolvedCurrencyKey(currencyLike?: null | number | { currencyKey?: number }): number | undefined {
  if (typeof currencyLike === 'number') return currencyLike;
  return currencyLike?.currencyKey;
}

function getTenantRef(tenantKey: number, em = DI.em) {
  return em.getReference(Tenant, { tenantKey } as unknown as Tenant);
}

function hasTransactionDate(transaction: TransactionLike): transaction is TransactionWithDate {
  return transaction.transactionDate !== null && transaction.transactionDate !== undefined;
}

function resolveAmountCurrency(transaction: TransactionLike): AmountCurrencyResolution {
  if (transaction.appuserSettlementAmount !== null && transaction.appuserSettlementAmount !== undefined) {
    return { amount: transaction.appuserSettlementAmount, currencyKey: getResolvedCurrencyKey(transaction.appuserCurrencyKey) };
  }
  return { amount: transaction.settlementAmount ?? null, currencyKey: getResolvedCurrencyKey(transaction.settlementCurrencyKey) };
}

function resolveRecurringCadence(
  value: unknown,
  fallback: RecurringCadence,
): RecurringCadence {
  return Object.values(RecurringCadence).includes(value as RecurringCadence)
    ? (value as RecurringCadence)
    : fallback;
}
