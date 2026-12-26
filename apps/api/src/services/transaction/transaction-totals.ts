import type { EntityManager } from '@mikro-orm/core';
import type { Big } from 'big.js';

import { rateScope } from '@service/currency/exchange-rate';
import { appliedRepaymentSql } from '@service/loan/loan-repayment-validity';
import { amountInCurrencySql, completenessFromCounts, currencyKeySql, loadDailyRates, needsRateSql, type ReportCompleteness, transactionDaySql, type UnconvertedCount } from '@service/reports/report-currency';
import { big, toNumber } from '@utils/money';

import { categoryLinesSql } from './category-lines';
import { netOfReimbursementsSql, reimbursedAmountsSql } from './reimbursement-sql';
import type { SqlCondition } from './transaction-scope';

/** How Postgres writes the key of each period. */
const PERIOD_FORMAT = { day: 'YYYY-MM-DD', month: 'YYYY-MM' } as const;

export interface TransactionTotals {
  completeness: ReportCompleteness;
  /** Rows totalled, those left out of the amount included. */
  count: number;
  /** By `YYYY-MM` or `YYYY-MM-DD`, newest first; one entry keyed `''` without `groupBy`. */
  periods: Map<string, TransactionPeriodTotal>;
}

/** In the total's currency, to 4 decimals. */
export interface TransactionPeriodTotal {
  /** Money in less money out. */
  amount: number;
  /** What the rows that add more than they take add up to. */
  moneyIn: number;
  /** What the rows that take more than they add take, as a positive amount. */
  moneyOut: number;
}

/**
 * The sum of a set of transactions in one currency, in SQL: the transaction list's total and the
 * dashboard's monthly cash flow are this one query, so they cannot disagree about the arithmetic.
 * It is the SQL counterpart of what the reports compute row by row in JavaScript
 * (`ReportCurrencyAmounts`, `spendingLinesOf`), and the consistency test holds the two equal.
 *
 * - **Currency.** A row's amount is read as `amountInCurrencySql`: its settlement amount when it
 *   was settled in the total's currency, else its amount in its member's currency, multiplied by
 *   the rate of its UTC day when that currency is another one. Rows are summed per member
 *   currency and day first, so each day's sum is converted once. A row with no converted amount,
 *   or no rate for its day, is left out and counted in `completeness`, never added at 1.
 * - **Lines.** With `lines`, a row adds only its category lines that pass (`category-lines.ts`):
 *   lines in categories that count as spending, lines in the filtered categories. Only a split
 *   row can have both kinds of line; any other row passes whole or not at all.
 * - **Reimbursements.** A row adds its amount net of its reimbursement links, as its lines do
 *   (`category-lines.ts`): a refund linked to an expense is that much less money in, and the
 *   expense that much less money out.
 * - **Loan repayments.** With `lines.spendingOnly`, a payment linked to a loan adds only its interest
 *   and fees, as money out: its principal pays down a debt, which is not spending
 *   (`ReportCurrencyAmounts.spendingAmountOf`). They are in the loan's currency, so they take that
 *   currency's rate for the payment's day, and the payment's own converted amount is not needed. A
 *   link the payment no longer fits (`appliedRepaymentSql`: reversed, or settled below its
 *   allocation) is suspended, and the payment counts whole. Without `spendingOnly` (the plain
 *   transaction list) every row adds its own amount.
 * - **In and out.** A row is money in when what it adds (its lines that pass) is positive, money
 *   out when it is negative, as the cash flow report reads income and expenses.
 * - **Periods.** With `groupBy`, rows are grouped by the day or month they fall in on the viewer's
 *   calendar: a bank booking (a date with no time) by its own date, any other row by its instant
 *   in `timeZone` (UTC when there is none), as `transactionCalendarDay`.
 */
export interface TransactionTotalsQuery {
  currency: { code: string; currencyKey: number };
  groupBy?: { timeZone?: string; unit: keyof typeof PERIOD_FORMAT };
  lines?: { categoryKeys?: { includeUncategorized: boolean; keys: readonly number[] }; spendingOnly?: boolean };
  /** The rows to total, as a condition on the transaction aliased `t`. */
  rows: SqlCondition;
  tenantKey: number;
}


interface TotalGroup {
  /** Postgres sends a `numeric` sum and a `count` as strings. */
  amountIn: null | number | string;
  amountOut: null | number | string;
  /** The settlement currency of a row with no converted amount; the member currency of one that needs a rate. */
  currencyCode: null | string;
  /** The UTC day, only for rows that need a rate. */
  day: null | string;
  missing: boolean;
  period: null | string;
  /**
   * The key of a payment linked to loans in more than one currency, whose parts are grouped on
   * their own: it is left out whole, and counted once, when any part has no rate. Null otherwise.
   */
  payment: null | number | string;
  transactions: number | string;
}

export async function getTransactionTotals(em: EntityManager, query: TransactionTotalsQuery): Promise<TransactionTotals> {
  const { currency, lines, rows, tenantKey } = query;
  const source = rowSourceSql(currency.currencyKey, lines?.spendingOnly === true);
  const amount = netOfReimbursementsSql('t', source.amount, 'reimbursed.reimbursed_amount');
  const leftOut = leftOutLinesSql(tenantKey, source.amount, lines);
  // Keep the category subquery in the lateral result. Otherwise PostgreSQL inlines it
  // into each sign check and sum, reading the same assignments up to three times.
  const keptAmount = leftOut === null ? `${amount} as amount` : `${amount} - ${leftOut} as amount offset 0`;
  const period = query.groupBy
    ? `to_char(case when t.transaction_date = date_trunc('day', t.transaction_date, 'UTC') then t.transaction_date at time zone 'UTC' else t.transaction_date at time zone ? end, '${PERIOD_FORMAT[query.groupBy.unit]}')`
    : 'null::text';
  const params = [...(query.groupBy ? [query.groupBy.timeZone ?? 'UTC'] : []), ...rows.params];

  const groups = await em.getConnection().execute<TotalGroup[]>(
    `select ${period} as period,
       ${source.missing} as missing,
       case when ${source.missing} then settlement_currency.code when ${source.needsRate} then ${source.currencyCode} end as "currencyCode",
       case when ${source.needsRate} then ${transactionDaySql('t')} end as day,
       sum(case when kept.amount > 0 then kept.amount else 0 end) as "amountIn",
       sum(case when kept.amount < 0 then -kept.amount else 0 end) as "amountOut",
       count(*) filter (where ${source.firstPart}) as transactions,
       ${source.payment} as payment
     from "transaction" t
     left join ${reimbursedAmountsSql(tenantKey)} reimbursed on reimbursed.transaction_key = t.transaction_key
     ${source.join}
     cross join lateral (select ${keptAmount}) kept
     left join "currency" member_currency on member_currency.currency_key = t.appuser_currency_key
     left join "currency" settlement_currency on settlement_currency.currency_key = t.settlement_currency_key
     where ${rows.sql}${query.groupBy ? ' and t.transaction_date is not null' : ''}
     group by 1, 2, 3, 4, 8
     order by 1 desc`,
    params, 'all', em.getTransactionContext(),
  );

  const unconverted: UnconvertedCount[] = groups.filter((group: TotalGroup) => group.missing);
  const converted = groups.filter((group: TotalGroup) => !group.missing);
  const rateFor = await loadDailyRates(em, currency.code, converted, rateScope(tenantKey));
  // Insertion order keeps the query's newest-first order.
  const totals = new Map<string, { in: Big; out: Big }>();
  const add = (group: TotalGroup, rate: number) => {
    const key = group.period ?? '';
    const total = totals.get(key) ?? { in: big(0), out: big(0) };
    totals.set(key, { in: total.in.plus(big(group.amountIn ?? 0).times(big(rate))), out: total.out.plus(big(group.amountOut ?? 0).times(big(rate))) });
  };
  const payments = new Map<string, TotalGroup[]>();
  /** Every currency of a payment left out whole, beside the one its count is filed under. */
  const alsoUnconverted: string[] = [];
  let count = 0;
  for (const group of groups) {
    count += Number(group.transactions);
    const key = group.period ?? '';
    if (!totals.has(key)) totals.set(key, { in: big(0), out: big(0) });
    if (group.missing) continue;
    if (group.payment != null) {
      const parts = payments.get(String(group.payment)) ?? [];
      parts.push(group);
      payments.set(String(group.payment), parts);
      continue;
    }
    const rate = rateFor(group);
    if (rate == null) {
      // No rate converts this member's currency on that day: the period keeps its other rows.
      unconverted.push({ currencyCode: group.currencyCode, transactions: group.transactions });
      continue;
    }
    add(group, rate);
  }
  // A payment repaying loans in several currencies counts only when every part converts, as
  // `ReportCurrencyAmounts.spendingAmountOf` reads it; otherwise it is left out once.
  for (const parts of payments.values()) {
    const rates = parts.map((part) => rateFor(part));
    const unconvertedParts = parts.filter((_part, index) => rates[index] == null);
    if (unconvertedParts.length > 0) {
      const [first, ...others] = unconvertedParts.map((part) => part.currencyCode);
      unconverted.push({ currencyCode: first ?? null, transactions: 1 });
      alsoUnconverted.push(...others.flatMap((code) => (code ? [code] : [])));
      continue;
    }
    for (const [index, part] of parts.entries()) add(part, rates[index] ?? 1);
  }
  if (!query.groupBy && totals.size === 0) totals.set('', { in: big(0), out: big(0) });

  const completeness = completenessFromCounts(currency.code, unconverted);
  return {
    completeness: { ...completeness, unconvertedCurrencies: [...new Set([...(completeness.unconvertedCurrencies ?? []), ...alsoUnconverted])].sort() },
    count,
    periods: new Map([...totals.entries()].map(([key, total]) => [key, { amount: toNumber(total.in.minus(total.out)), moneyIn: toNumber(total.in), moneyOut: toNumber(total.out) }])),
  };
}

/**
 * What a row aliased `t` adds before reimbursements, lines and any rate, and the currency it is in.
 *
 * Every row adds `amountInCurrencySql`, in its member's currency (or the total's, when it settled
 * in it). With `loanCosts`, a payment with applied loan repayment links (`repayment`) adds instead
 * minus the interest and fees of its links, one part per loan currency: its own converted amount
 * is not read, so it is never missing, and it needs a rate when the loan's currency is not the
 * total's. Only its first part counts as a transaction, and a payment with parts in several
 * currencies is named (`payment`) so that it is converted, or left out, whole.
 */
function rowSourceSql(currencyKey: number, loanCosts: boolean) {
  const memberAmount = amountInCurrencySql('t', currencyKey);
  const memberNeedsRate = needsRateSql('t', currencyKey);
  if (!loanCosts) {
    return { amount: memberAmount, currencyCode: 'member_currency.code', firstPart: 'true', join: '', missing: 't.appuser_settlement_amount is null', needsRate: memberNeedsRate, payment: 'null::int' };
  }
  const isRepayment = 'repayment.currency_key is not null';
  return {
    amount: `(case when ${isRepayment} then -repayment.cost else ${memberAmount} end)`,
    currencyCode: `(case when ${isRepayment} then repayment.currency_code else member_currency.code end)`,
    firstPart: 'repayment.first_part is not false',
    join: `left join lateral (
       select loan.currency_key, loan_currency.code as currency_code,
         sum(coalesce(link.interest_amount, 0) + coalesce(link.fee_amount, 0)) as cost,
         row_number() over (order by loan.currency_key) = 1 as first_part,
         count(*) over () > 1 as several_currencies
       from "loan_repayment_link" link
       join "loan" loan on loan.loan_key = link.loan_key and loan.tenant_key = link.tenant_key
       join "currency" loan_currency on loan_currency.currency_key = loan.currency_key
       where link.transaction_key = t.transaction_key and ${appliedRepaymentSql('link', 't')}
       group by loan.currency_key, loan_currency.code
     ) repayment on true`,
    missing: `(not (${isRepayment}) and t.appuser_settlement_amount is null)`,
    needsRate: `(case when ${isRepayment} then repayment.currency_key <> ${currencyKeySql(currencyKey)} else ${memberNeedsRate} end)`,
    payment: '(case when repayment.several_currencies then t.transaction_key end)',
  };
}

/**
 * The part of the row aliased `t` in lines the total does not add, as the lines share out
 * `amountSql` (what the row adds, before any rate).
 */
function leftOutLinesSql(tenantKey: number, amountSql: string, lines: TransactionTotalsQuery['lines']): null | string {
  const kept: string[] = [];
  if (lines?.spendingOnly) kept.push('line.counts_as_spending');
  const categories = lines?.categoryKeys;
  if (categories && (categories.keys.length > 0 || categories.includeUncategorized)) {
    const keys = categories.keys.map((key) => {
      if (!Number.isSafeInteger(key)) throw new TypeError('category keys must be integers');
      return String(key);
    });
    const matches = [...(keys.length > 0 ? [`line.category_key = any(array[${keys.join(', ')}]::int[])`] : []), ...(categories.includeUncategorized ? ['line.category_key is null'] : [])];
    kept.push(`(${matches.join(' or ')})`);
  }
  if (kept.length === 0) return null;
  return `coalesce((select sum(line.appuser_settlement_amount) from ${categoryLinesSql(tenantKey, { amountSql })} line
    where line.transaction_key = t.transaction_key and not coalesce(${kept.join(' and ')}, false)), 0)`;
}
