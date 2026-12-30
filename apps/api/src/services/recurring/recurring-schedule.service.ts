import type { FilterQuery } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/database/di';
import { toDate } from '@app/database/sql';
import { RecurringSeries } from '@entity/RecurringSeries';
import { fundedSettlementAmountSql } from '@service/transaction/funded-settlement';
import { bankSyncedTransactionSql } from '@service/transaction/transaction-deletion.service';
import { notExpiredTransactionSql, postedTransactionSql } from '@service/transaction/transaction-status';
import { notTransferSql } from '@service/transaction/transaction-type-sql';

import { buildRecurringSchedule, type RecurringScheduleEntry, type RecurringScheduleOccurrence } from './recurring-schedule';
import { RecurringOccurrenceMatchStatus, RecurringSeriesStatus } from './recurring-types';

/**
 * How far outside the requested range occurrences are read, so a payment a few days before or
 * after its expected date still settles that cycle. Wider than the schedule's ten-day window.
 */
export const RECURRING_MATCH_MARGIN_MS = 11 * 86_400_000;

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
      firstSeenAt: item.firstSeenAt,
      lastSeenAt: item.lastSeenAt,
      nextExpectedAt: item.nextExpectedAt,
      recurringSeriesKey: item.recurringSeriesKey,
    })),
    occurrences,
    { from: input.from, to: input.to },
  );
}

/** Match payments for the calendar and forecast using the series each caller can see. */
export async function loadRecurringScheduleOccurrences(
  em: EntityManager, series: RecurringSeries[], { excludeHidden, from, to }: Pick<LoadRecurringScheduleInput, 'from' | 'to'> & { excludeHidden?: boolean },
): Promise<RecurringScheduleOccurrence[]> {
  return loadPaidRecurringOccurrences(em, series, {
    excludeHidden,
    from: new Date(from.getTime() - RECURRING_MATCH_MARGIN_MS),
    to: new Date(to.getTime() + RECURRING_MATCH_MARGIN_MS),
  });
}

/** A matched payment, with what a balance needs to know about its charge. */
export interface PaidRecurringOccurrence extends RecurringScheduleOccurrence {
  /**
   * What the charge took from its account, in the account's currency: the bank's own amount when a
   * person edited a bank's row. Null when it settled in another currency, or for a manual entry.
   */
  accountAmount: null | number;
  /** The account the charge is on; null for a manual entry. */
  accountKey: null | number;
  /** The bank has not posted the charge yet. */
  pending: boolean;
  /** The charge; null for a manual entry. */
  transactionKey: null | number;
}

/** Read the current details of matched charges and the saved details of manual payments. */
export async function loadPaidRecurringOccurrences(
  em: EntityManager, series: readonly RecurringSeries[], { excludeHidden, from, requireVerifiedCharges, to }: { excludeHidden?: boolean; from?: Date; requireVerifiedCharges?: boolean; to: Date },
): Promise<PaidRecurringOccurrence[]> {
  if (series.length === 0) return [];
  const date = 'coalesce(charge.transaction_date, occurrence.occurrence_date)';
  const settlement = 'coalesce(charge.edited_settlement_amount, charge.settlement_amount)';
  const funded = fundedSettlementAmountSql('charge');
  const charged = `case when charge.edited_settlement_amount is not null and ${bankSyncedTransactionSql('charge', 'account')}
    then coalesce(charge.unedited_settlement_amount, charge.settlement_amount) else ${funded} end`;
  const hasConvertedAmount = 'charge.appuser_settlement_amount is not null and charge.appuser_currency_key is not null';
  // Keep the row in sequence so a comparison cannot jump over an estimate
  // to an older charge. Existing calendar, forecast and story amounts stay unchanged.
  const unverified = requireVerifiedCharges ? `when charge.transaction_date is null
      or charge.settlement_basis = 'estimated' or charge.fx_status in ('missing', 'provisional')
      or (${hasConvertedAmount} and charge.appuser_currency_key is distinct from charge.settlement_currency_key
        and coalesce(charge.fx_status, '') <> 'exact') then null` : '';
  // A linked occurrence inherits account visibility from its series. A series with no account
  // can only use a charge from a shared account. Standalone manual occurrences keep their values.
  const query = `select
    case when occurrence.transaction_key is null then occurrence.amount
      ${unverified}
      when ${hasConvertedAmount} and ${funded} <> ${settlement}
        then abs(charge.appuser_settlement_amount * ${funded} / nullif(${settlement}, 0))
      when ${hasConvertedAmount} then abs(charge.appuser_settlement_amount) else abs(${funded}) end as amount,
    case when charge.settlement_currency_key = account.currency_key then abs(${charged}) end as "accountAmount",
    account.account_key as "accountKey", (charge.transaction_key is not null and not ${postedTransactionSql('charge')}) as pending,
    currency.code as currency, ${date} as date,
    occurrence.match_status as "matchStatus", occurrence.recurring_series_key as "seriesKey", charge.transaction_key as "transactionKey"
    from "recurring_occurrence" occurrence
    join "recurring_series" series on series.recurring_series_key = occurrence.recurring_series_key
    left join "transaction" charge on charge.transaction_key = occurrence.transaction_key and charge.tenant_key = series.tenant_key
    left join "account" account on account.account_key = charge.account_key and account.tenant_key = series.tenant_key
    left join "currency" currency on currency.currency_key = case
      when occurrence.transaction_key is null then occurrence.currency_key
      when ${hasConvertedAmount} then charge.appuser_currency_key else charge.settlement_currency_key end
    where occurrence.recurring_series_key in (?) and occurrence.deleted_at is null
      and occurrence.match_status in ('${RecurringOccurrenceMatchStatus.matched}', '${RecurringOccurrenceMatchStatus.manual_added}')
      and ${date} <= ? ${from ? `and ${date} >= ?` : ''}
      and (occurrence.transaction_key is null or (
        account.account_key is not null and account.deleted_at is null and charge.deleted_at is null
        ${excludeHidden ? 'and charge.hidden = false' : ''}
        and (series.account_key = account.account_key or (series.account_key is null and account.is_private = false))
        and charge.transfer_counterpart_key is null and ${notTransferSql('charge')} and ${notExpiredTransactionSql('charge')}
        and coalesce(${funded}, charge.appuser_settlement_amount, 0) < 0))
    order by date, occurrence.recurring_occurrence_key`;
  const occurrences = await em.execute<(Omit<PaidRecurringOccurrence, 'accountAmount' | 'amount' | 'date'> & { accountAmount: null | number | string; amount: null | number | string; date: Date | string })[]>(query, [
    series.map((item) => item.recurringSeriesKey),
    to,
    ...(from ? [from] : []),
  ]);
  return occurrences.map((occurrence) => ({
    ...occurrence,
    accountAmount: occurrence.accountAmount === null ? null : Number(occurrence.accountAmount),
    amount: occurrence.amount === null ? null : Number(occurrence.amount),
    date: toDate(occurrence.date),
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
