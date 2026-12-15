import { differenceInCalendarDays, endOfDay, startOfMonth, subDays } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { Request, Response } from 'express';
import { sql } from 'kysely';

import { sqlQuery } from '@app/database/sql';
import { authedContext } from '@middleware/authed-context';
import { visibleAccountSql } from '@service/account/account-visibility-sql';
import { rateScope } from '@service/currency/exchange-rate';
import { amountInCurrencySql, completenessFromCounts, loadDailyRates, needsRateSql, transactionDaySql } from '@service/reports/report-currency';
import { transactionDateRangeExpression } from '@service/transaction/transaction-date-range';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';
import { accountNameOrNull } from '@utils/account-name';
import { big, toNumber } from '@utils/money';
import { getAccountMetricsRequestSchema, getAccountsMetricsRequestSchema } from '@validators/account';
import { zParse } from '@validators/parser';

import { DI } from '../../app.js';

interface MetricsOptions {
  accountId?: number;
  fromDate?: Date;
  timezone?: string;
  toDate?: Date;
}

export async function getAccountMetrics(req: Request, res: Response) {
  const { params: { accountId }, query } = await zParse(getAccountMetricsRequestSchema, req);
  return res.json(await accountMetrics(req, { ...query, accountId }));
}

export async function getAccountsMetrics(req: Request, res: Response) {
  const { query } = await zParse(getAccountsMetricsRequestSchema, req);
  return res.json(await accountMetrics(req, query));
}

async function accountMetrics(req: Request, options: MetricsOptions) {
  const { appuserKey, tenantKey, user } = authedContext(req);
  if (!user.currencyKey.code) await DI.em.populate(user, ['currencyKey']);
  const { code: currencyCode, currencyKey } = user.currencyKey;
  const { current, previous } = comparisonRanges(options);
  const amount = sql.raw<number>(amountInCurrencySql('t', currencyKey));
  const needsRate = sql.raw<boolean>(needsRateSql('t', currencyKey));
  const missingAmount = sql<boolean>`t.transaction_key is not null and t.appuser_settlement_amount is null`;
  const sourceCurrency = sql<null | string>`case when ${missingAmount} then settlement_currency.code when ${needsRate} then member_currency.code end`;
  const rateDay = sql<null | string>`case when ${needsRate} then ${sql.raw(transactionDaySql('t'))} end`;

  // Group foreign amounts by currency and rate day, so the exchange-rate
  // lookup depends on the number of rate days rather than the number of rows.
  const rows = await sqlQuery(DI.em)
    .selectFrom('account as a')
    .leftJoin('transaction as t', (join) => join
      .onRef('t.account_key', '=', 'a.account_key')
      .onRef('t.tenant_key', '=', 'a.tenant_key')
      .on('t.hidden', '=', false)
      .on('t.deleted_at', 'is', null)
      .on(sql.raw<boolean>(notExpiredTransactionSql('t')))
      .on(sql<boolean>`(${current} or ${previous})`))
    .leftJoin('currency as member_currency', 'member_currency.currency_key', 't.appuser_currency_key')
    .leftJoin('currency as settlement_currency', 'settlement_currency.currency_key', 't.settlement_currency_key')
    .select([
      sql<number>`a.account_key`.as('accountKey'),
      sql<null | string>`a.account_name`.as('accountName'),
      sourceCurrency.as('currencyCode'),
      rateDay.as('day'),
      missingAmount.as('missing'),
      sql<null | string>`sum(${amount}) filter (where ${current} and ${amount} > 0)::text`.as('inflowCurrent'),
      sql<null | string>`sum(${amount}) filter (where ${previous} and ${amount} > 0)::text`.as('inflowPrevious'),
      sql<null | string>`sum(-${amount}) filter (where ${current} and ${amount} < 0)::text`.as('outflowCurrent'),
      sql<null | string>`sum(-${amount}) filter (where ${previous} and ${amount} < 0)::text`.as('outflowPrevious'),
      sql<number>`count(t.transaction_key) filter (where ${current})::int`.as('countCurrent'),
      sql<number>`count(t.transaction_key) filter (where ${previous})::int`.as('countPrevious'),
    ])
    .where('a.tenant_key', '=', tenantKey)
    .where('a.deleted_at', 'is', null)
    .where(sql<boolean>`${sql.raw(visibleAccountSql('a', appuserKey))}`)
    .$if(options.accountId !== undefined, (query) => query.where('a.account_key', '=', options.accountId))
    .groupBy(['a.account_key', 'a.account_name', sourceCurrency, rateDay, missingAmount])
    .execute();

  const rateFor = await loadDailyRates(DI.em, currencyCode, rows, rateScope(tenantKey));
  const unconverted = rows.filter((group) => group.missing || rateFor(group) == null)
    .map((group) => ({ currencyCode: group.currencyCode, transactions: group.countCurrent + group.countPrevious }));
  const metrics = [...Map.groupBy(rows, (row) => row.accountKey)].map(([accountKey, groups]) => {
    const name = groups[0]?.accountName;
    let inflowCurrent = big(0);
    let inflowPrevious = big(0);
    let outflowCurrent = big(0);
    let outflowPrevious = big(0);
    let countCurrent = 0;
    let countPrevious = 0;
    for (const group of groups) {
      countCurrent += group.countCurrent;
      countPrevious += group.countPrevious;
      const rate = rateFor(group);
      if (group.missing || rate == null) continue;
      inflowCurrent = inflowCurrent.plus(big(group.inflowCurrent).times(rate));
      inflowPrevious = inflowPrevious.plus(big(group.inflowPrevious).times(rate));
      outflowCurrent = outflowCurrent.plus(big(group.outflowCurrent).times(rate));
      outflowPrevious = outflowPrevious.plus(big(group.outflowPrevious).times(rate));
    }
    const inflowDelta = inflowCurrent.minus(inflowPrevious);
    const outflowDelta = outflowCurrent.minus(outflowPrevious);
    return {
      accountKey,
      accountName: accountNameOrNull(name),
      currencyCode,
      inflowCurrentPeriod: toNumber(inflowCurrent),
      inflowDelta: toNumber(inflowDelta),
      inflowDeltaPercentage: inflowPrevious.eq(0) ? toNumber(inflowCurrent) : toNumber(inflowDelta.div(inflowPrevious).times(100), 2),
      inflowPastPeriod: toNumber(inflowPrevious),
      outflowCurrentPeriod: toNumber(outflowCurrent),
      outflowDelta: toNumber(outflowDelta),
      outflowDeltaPercentage: outflowPrevious.eq(0) ? toNumber(outflowCurrent) : toNumber(outflowDelta.div(outflowPrevious).times(100), 2),
      outflowPastPeriod: toNumber(outflowPrevious),
      transactionCountCurrentPeriod: countCurrent,
      transactionCountDelta: countCurrent - countPrevious,
      transactionCountDeltaPercentage: toNumber(big(countCurrent - countPrevious).times(100).div(countPrevious || 1), 2),
      transactionCountPastPeriod: countPrevious,
      type: 'inflow' as const,
    };
  });
  return { completeness: completenessFromCounts(currencyCode, unconverted), currencyCode, metrics };
}

function comparisonRanges({ fromDate, timezone, toDate }: MetricsOptions) {
  const end = toDate ?? new Date();
  const day = (date: Date) => new Date(`${formatInTimeZone(date, timezone ?? 'UTC', 'yyyy-MM-dd')}T00:00:00.000Z`);
  const firstDay = (date: Date) => `${formatInTimeZone(date, timezone ?? 'UTC', 'yyyy-MM')}-01T00:00:00`;
  // A bounded end alone is the accounts overview's All Time request. A request
  // with no bounds still defaults to the current month.
  const start = fromDate ?? (toDate ? undefined : timezone ? fromZonedTime(firstDay(end), timezone) : startOfMonth(end));
  const current = transactionDateRangeExpression('t.transaction_date', { from: start, timeZone: timezone, to: end });
  if (!start || end < start) return { current, previous: sql<boolean>`false` };

  if (!timezone) {
    const days = differenceInCalendarDays(end, start) + 1;
    return {
      current,
      previous: transactionDateRangeExpression('t.transaction_date', { from: subDays(start, days), to: endOfDay(subDays(start, 1)) }),
    };
  }
  // Work in calendar days before converting each boundary to the viewer's time
  // zone. Subtracting elapsed hours would shift the comparison at DST changes.
  const dayCount = Math.round((day(end).getTime() - day(start).getTime()) / 86_400_000) + 1;
  const previousFirstDay = new Date(day(start).getTime() - dayCount * 86_400_000).toISOString().slice(0, 10);
  const currentFirstDay = day(start).toISOString().slice(0, 10);
  return {
    current,
    previous: transactionDateRangeExpression('t.transaction_date', {
      from: fromZonedTime(`${previousFirstDay}T00:00:00`, timezone),
      timeZone: timezone,
      to: new Date(fromZonedTime(`${currentFirstDay}T00:00:00`, timezone).getTime() - 1),
    }),
  };
}
