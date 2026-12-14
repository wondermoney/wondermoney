import type { FilterQuery } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/database/di';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { NOT_EXPIRED_TRANSACTION } from '@service/transaction/transaction-status';

import { buildRecurringSchedule, type RecurringScheduleEntry, type RecurringScheduleOccurrence } from './recurring-schedule';
import { RecurringSeriesStatus } from './recurring-types';

/**
 * How far outside the requested range occurrences are read, so a payment a few days before or
 * after its expected date still settles that cycle. Wider than the schedule's ten-day window.
 */
const OCCURRENCE_MATCH_WINDOW_MS = 11 * 86_400_000;

export interface LoadRecurringScheduleInput {
  em?: EntityManager;
  from: Date;
  tenantKey: number;
  to: Date;
}

/**
 * The calendar entries of every confirmed recurring series in a household, for `[from, to]`.
 *
 * The caller arms the tenant filter on the request EM (`setTenantContext`), so the series query
 * also applies the per-account privacy carve-out: a series detected from a private account is
 * returned only to that account's owner. The occurrences are read through the series keys, so
 * they inherit the same scope.
 */
export async function loadRecurringSchedule(input: LoadRecurringScheduleInput): Promise<RecurringScheduleEntry[]> {
  const em = input.em ?? DI.em;
  const series = await em.find(
    RecurringSeries,
    tenantSeriesWhere(input.tenantKey, { status: RecurringSeriesStatus.confirmed }),
    { populate: ['currencyKey'] },
  );
  const occurrences = await loadRecurringScheduleOccurrences(em, series, input);

  return buildRecurringSchedule(
    series.map((item) => ({
      amountType: item.amountType,
      averageAmount: item.averageAmount,
      cadence: item.cadence,
      currency: item.currencyKey?.code ?? null,
      displayName: item.displayName,
      expectedAmount: item.expectedAmount,
      expectedAmountMax: item.expectedAmountMax,
      nextExpectedAt: item.nextExpectedAt,
      recurringSeriesKey: item.recurringSeriesKey,
    })),
    occurrences,
    { from: input.from, to: input.to },
  );
}

/** Match payments for the calendar and forecast using the series each caller can see. */
export async function loadRecurringScheduleOccurrences(
  em: EntityManager, series: RecurringSeries[], { from, to }: Pick<LoadRecurringScheduleInput, 'from' | 'to'>,
): Promise<RecurringScheduleOccurrence[]> {
  if (series.length === 0) return [];
  const occurrences = await em.find(
    RecurringOccurrence,
    {
      // The saved match can outlive an expired charge. Standalone manual occurrences still count.
      $or: [{ transactionKey: null }, { transactionKey: NOT_EXPIRED_TRANSACTION }],
      deletedAt: null,
      occurrenceDate: {
        $gte: new Date(from.getTime() - OCCURRENCE_MATCH_WINDOW_MS),
        $lte: new Date(to.getTime() + OCCURRENCE_MATCH_WINDOW_MS),
      },
      recurringSeriesKey: { $in: series },
    },
    // The series scope the occurrences. Hiding a linked charge does not change whether it expired.
    { filters: false, populate: ['currencyKey'] },
  );
  return occurrences.map((occurrence) => ({
    amount: occurrence.amount,
    currency: occurrence.currencyKey?.code ?? null,
    date: occurrence.occurrenceDate,
    matchStatus: occurrence.matchStatus,
    seriesKey: occurrence.recurringSeriesKey.recurringSeriesKey,
  }));
}

/**
 * A series query scoped to one household.
 *
 * `Object.assign` is deliberate: it keeps the tenant key a plain number (what the query needs)
 * while the intersection with `FilterQuery` satisfies the entity-relation type, the same shape
 * the recurring controller uses.
 */
function tenantSeriesWhere(tenantKey: number, filters: FilterQuery<RecurringSeries> = {}) {
  return Object.assign({ deletedAt: null, tenantKey }, filters);
}
