import type { EntityManager } from '@mikro-orm/postgresql';
import { type Kysely, type RawBuilder, sql, type SqlBool } from 'kysely';

import { DI } from '@app/app';
import { anyOf, type SqlDatabase, sqlQuery } from '@app/database/sql';
import { rateScope } from '@service/currency/exchange-rate';
import type { MemberFilter } from '@service/household/member-attribution';
import { appliedRepaymentSql } from '@service/loan/loan-repayment-validity';
import { completenessFromCounts, loadDailyRates, needsRateSql, type ReportCompleteness, transactionDaySql, type UnconvertedCount } from '@service/reports/report-currency';
import { categoryLinesSql } from '@service/transaction/category-lines';
import { fundedSettlementAmountSql } from '@service/transaction/funded-settlement';
import { type TransactionDateRange, transactionDateRangeExpression } from '@service/transaction/transaction-date-range';
import { type TransactionScope, transactionScopeExpression } from '@service/transaction/transaction-scope';
import { unpostedTransactionSql } from '@service/transaction/transaction-status';
import { buildEffectiveSpendingAmountSql } from '@utils/account-amounts';

import { type BudgetMonth, budgetMonthNumber, budgetMonthNumberSql, budgetPeriodRange } from './budget-period';

export interface BudgetSpendingCategory {
  category_amount: number;
  category_bg_color: string;
  category_budgeted_amount: number;
  category_icon: string;
  category_is_system_category: boolean;
  category_key: number;
  category_recurrency: string;
  category_text_color: string;
  child_category_name: null | string;
  parent_category_bg_color: string;
  parent_category_icon: string;
  parent_category_key: null | number;
  parent_category_name: string;
  parent_category_text_color: string;
}

export interface BudgetSpendingInput {
  accountKeys: number[];
  /** Count only dates before this instant, using the same budget date as the month bounds. */
  before?: Date;
  /** The budget's currency: what its budgeted amounts are in, and what its spending is shown in. */
  currency: { code: string; currencyKey: number };
  /** A report's narrowing of the transactions counted ({@link BudgetRowFilter}); absent: the budget's own. */
  filter?: BudgetRowFilter;
  /** Only what these members spent, or Shared (`member-attribution.ts`); absent: the household's. */
  members?: MemberFilter;
  /**
   * Measure every row in this budget month instead of its own: a month's spending in the rows'
   * categories whether or not the budget has rows for that month (suggestions read the months
   * before the budget existed).
   */
  month?: BudgetMonth;
  period: 'annual' | 'monthly';
  /** The budget's `periodStartDay`: which days each row's month covers (`budget-period.ts`). */
  periodStartDay: number;
  templateKeys: number[];
  tenantKey: number;
  viewerAppuserKey: number;
}

/**
 * What a report over a budget (budget vs actual) narrows its transactions to. It only ever leaves
 * rows out of what the budget counts. The range is read on the budget's own date ({@link
 * budgetDateSql}), so a posted installment is in it by its schedule, as in the budget month.
 */
export interface BudgetRowFilter {
  dateRange?: TransactionDateRange;
  /** Only rows stored in this member currency (`TransactionScope.memberCurrencyCode`). */
  memberCurrencyCode?: string;
  merchantKeys?: readonly number[];
  /** Only rows with any of these tags. */
  tagKeys?: readonly number[];
}

/** The rate converting one member currency into the budget's currency on one UTC day. */
export interface BudgetDayRate {
  currencyKey: number;
  /** `YYYY-MM-DD`, {@link transactionDaySql}. */
  day: string;
  rate: number;
}

/** The rows to measure. An annual view restricts each row to its own month's account links. */
export type BudgetRowsInput = Omit<BudgetSpendingInput, 'period'> & { period?: BudgetSpendingInput['period'] };

/** One budget row's spending ({@link getBudgetRowSpending}). */
export interface BudgetRowSpending {
  /** False when some of the row's transactions could not be converted and are left out of `spent`. */
  complete: boolean;
  spent: number;
}

export interface BudgetSpending {
  categories: BudgetSpendingCategory[];
  completeness: ReportCompleteness;
}

/**
 * Aggregate category spending for budget readers. Transaction visibility is deliberately
 * attached to the transaction LEFT JOIN: filtering it in WHERE would drop zero-spend categories.
 *
 * Rows are category lines (`category-lines.ts`): a split transaction counts in each of its lines'
 * categories for that line's share, and never twice. A line's amount is its share of the
 * transaction's amount in the account owner's currency. A line in another currency than the
 * budget's is multiplied by the rate of its transaction's day from `rates`; with no rate there it
 * adds nothing (the caller counts it). A loan repayment adds its interest and fees instead, which
 * are in the loan's currency: converted the same way, at the rate of the repayment's day from
 * `rates` for the loan's currency.
 */
export function buildBudgetSpendingQuery(db: Kysely<SqlDatabase>, input: BudgetSpendingInput, rates: BudgetDayRate[]) {
  const { tenantKey } = input;
  const monthlyChildData = buildRowSpendingQuery(db, input, rates, input.period === 'annual');
  const mixedRecurrence = sql`COUNT(DISTINCT COALESCE(category_recurrency, 'ANNUALLY')) > 1`;

  // Keep the stored amount and cadence when they share one recurrence. If it changed during the
  // year, sum the monthly equivalents into one row that consumers can display without rescaling.
  const childCategoryAmounts = input.period === 'annual'
    ? db
        .selectFrom('monthly_child_category_data')
        .select([
          'child_category_key', 'child_category_name', 'child_category_icon', 'child_category_text_color',
          'child_category_bg_color', 'child_category_is_system_category', 'parent_category_key', 'parent_category_name',
          sql<number>`SUM(category_amount)`.as('category_amount'),
          sql<number>`CASE WHEN ${mixedRecurrence}
            THEN SUM(${monthlyBudgetAmount('category_budgeted_amount', 'category_recurrency')})
            ELSE SUM(category_budgeted_amount) END`.as('category_budgeted_amount'),
          sql<string>`CASE WHEN ${mixedRecurrence} THEN 'MONTHLY' ELSE MAX(category_recurrency) END`.as('category_recurrency'),
        ])
        .groupBy([
          'child_category_key', 'child_category_name', 'child_category_icon', 'child_category_text_color',
          'child_category_bg_color', 'child_category_is_system_category', 'parent_category_key', 'parent_category_name',
        ])
    : monthlyChildData;

  const parentBudgetAmount = input.period === 'annual'
    ? sql<number>`SUM(COALESCE(${monthlyBudgetAmount('child_category_amounts.category_budgeted_amount', 'child_category_amounts.category_recurrency')}, 0))`
    : sql<number>`SUM(COALESCE(child_category_amounts.category_budgeted_amount, 0))`;

  // A parent row adds up its subcategories' rows of this budget only (`child_category_amounts`,
  // bound to the budget's rows and the household): any other join here would repeat those rows.
  const parentCategoryAmounts = db
    .selectFrom('category as parent_category')
    .leftJoin('category as child_category', 'parent_category.category_key', 'child_category.parent_category_category_key')
    .leftJoin('child_category_amounts', 'child_category.category_key', 'child_category_amounts.child_category_key')
    .select([
      'parent_category.category_key as parent_category_key',
      'parent_category.name as parent_category_name',
      'parent_category.icon as parent_category_icon',
      'parent_category.text_color as parent_category_text_color',
      'parent_category.bg_color as parent_category_bg_color',
      'parent_category.is_system_category as parent_category_is_system_category',
      sql<number>`SUM(COALESCE(child_category_amounts.category_amount, 0))`.as('category_amount'),
      parentBudgetAmount.as('category_budgeted_amount'),
    ])
    .where('parent_category.parent_category_category_key', 'is', null)
    .where('parent_category.deleted_at', 'is', null)
    .where('child_category.deleted_at', 'is', null)
    .where((eb) => eb.or([eb('parent_category.tenant_key', '=', tenantKey), eb('parent_category.tenant_key', 'is', null)]))
    .groupBy(['parent_category.category_key', 'parent_category.name']);

  const commonTableExpressions = [
    ...(input.period === 'annual' ? [sql`"monthly_child_category_data" as ${monthlyChildData}`] : []),
    sql`"child_category_amounts" as ${childCategoryAmounts}`,
    sql`"parent_category_amounts" as ${parentCategoryAmounts}`,
  ];

  return sql<BudgetSpendingCategory>`with ${sql.join(commonTableExpressions)}
    select "t"."child_category_name", "t"."parent_category_name", "t"."category_amount", "t"."category_budgeted_amount",
      "t"."category_recurrency",
      COALESCE(t.child_category_icon, t.parent_category_icon) as category_icon,
      COALESCE(t.child_category_text_color, t.parent_category_text_color) as category_text_color,
      COALESCE(t.child_category_bg_color, t.parent_category_bg_color) as category_bg_color,
      COALESCE(t.child_category_is_system_category, t.parent_category_is_system_category) as category_is_system_category,
      COALESCE(t.child_category_key, t.parent_category_key) as category_key,
      CASE WHEN t.child_category_key IS NOT NULL THEN t.parent_category_key END as parent_category_key
    from (
      select "child_category_name", "parent_category_name", "category_amount", "category_recurrency", "child_category_icon",
        "child_category_text_color", "child_category_bg_color", "child_category_is_system_category",
        null as parent_category_icon, null as parent_category_text_color,
        null as parent_category_bg_color, null as parent_category_is_system_category,
        COALESCE(category_budgeted_amount, 0) as category_budgeted_amount, "child_category_key", "parent_category_key"
      from "child_category_amounts"
      union all
      select CAST(null AS text) as child_category_name, "parent_category_name", "category_amount",
        null as category_recurrency, null as child_category_icon,
        null as child_category_text_color, null as child_category_bg_color,
        null as child_category_is_system_category, "parent_category_icon", "parent_category_text_color",
        "parent_category_bg_color", "parent_category_is_system_category",
        COALESCE(category_budgeted_amount, 0) as category_budgeted_amount,
        null as child_category_key, "parent_category_key"
      from "parent_category_amounts"
    ) as "t"
    where "parent_category_name" is not null
    order by "parent_category_name" asc, "child_category_name" desc`;
}

/**
 * Category spending per child category (`perRow` false: one month's rows) or per budget row
 * (`perRow` true: each row's own year and month, keyed by `budget_template_category_key`). Every
 * budget figure (the month, the year, and the months rollover walks) is this one query.
 */
function buildRowSpendingQuery(db: Kysely<SqlDatabase>, input: BudgetRowsInput, rates: BudgetDayRate[], perRow: boolean) {
  const { templateKeys, tenantKey } = input;
  // An integer primary key, inlined into the raw amount expressions.
  const budgetCurrencyKey = input.currency.currencyKey;
  // A line is its share of the transaction's amount in the budget's currency (`categoryLines`): a
  // row settled in that currency reads as its settlement amount, any other one needs its day's rate.
  const rate = `(CASE WHEN ${needsRateSql('transaction', budgetCurrencyKey)} THEN ${dayRateSql('"transaction".appuser_currency_key')} ELSE 1 END)`;
  const repaymentRate = `(CASE WHEN loan.currency_key = ${String(budgetCurrencyKey)} THEN 1 ELSE ${dayRateSql('loan.currency_key')} END)`;
  // Each category line's share of its transaction (the whole amount for an unsplit one), converted
  // at its transaction's day rate.
  const amount = sql.raw(buildEffectiveSpendingAmountSql('category_line', 'loan_repayment_link', rate, repaymentRate));
  const annualColumns = perRow
    ? ['budget_template_category.budget_template_category_key', 'budget_template_category.year', 'budget_template_category.month']
    : [];

  return db
    .with((cte) => cte('budget_rates').materialized(), (qb) => qb
      .selectNoFrom(sql`${JSON.stringify(Object.fromEntries(rates.map(({ currencyKey, day, rate: value }) => [`${currencyKey}:${day}`, value])))}::jsonb`.as('by_day')))
    .with((cte) => cte('budget_lines').materialized(), () => budgetLines(db, input).select(sql<null | number>`${amount}`.as('amount')))
    .selectFrom('budget')
    .innerJoin('budget_template_category', 'budget.budget_key', 'budget_template_category.budget_key')
    .innerJoin('category as child_category', 'budget_template_category.category_key', 'child_category.category_key')
    .leftJoin('category as parent_category', 'child_category.parent_category_category_key', 'parent_category.category_key')
    .leftJoin('budget_lines', (join) => join.on(rowTakesLine(input)))
    .select([
      'child_category.category_key as child_category_key',
      'child_category.name as child_category_name',
      'child_category.icon as child_category_icon',
      'child_category.text_color as child_category_text_color',
      'child_category.bg_color as child_category_bg_color',
      'child_category.is_system_category as child_category_is_system_category',
      'parent_category.name as parent_category_name',
      'parent_category.category_key as parent_category_key',
      ...annualColumns,
      // Money out of the category, net of refunds, floored at zero: a refund-only month spent nothing.
      sql<number>`GREATEST(-SUM(COALESCE("budget_lines"."amount", 0)), 0)`.as('category_amount'),
      'budget_template_category.amount_budgeted as category_budgeted_amount',
      'budget_template_category.recurrency as category_recurrency',
    ])
    .where(anyOf('budget_template_category.budget_template_category_key', templateKeys))
    .where('parent_category.name', 'is not', null)
    .where('child_category.deleted_at', 'is', null)
    .where('parent_category.deleted_at', 'is', null)
    .where((eb) => eb.or([eb('child_category.tenant_key', '=', tenantKey), eb('child_category.tenant_key', 'is', null)]))
    .where((eb) => eb.or([eb('parent_category.tenant_key', '=', tenantKey), eb('parent_category.tenant_key', 'is', null)]))
    .groupBy([
      'child_category.category_key',
      'parent_category.name',
      'parent_category.category_key',
      'child_category.name',
      ...annualColumns,
      'budget_template_category.amount_budgeted',
      'budget_template_category.recurrency',
    ]);
}

/**
 * The rate of the transaction's day for the currency in the column `currencyKey`, null with none
 * (`budget_rates`, the `rates` of {@link buildRowSpendingQuery} by currency and day). Looked up, not
 * joined: PostgreSQL underestimates a budget's transactions, and then compares each one with the rate
 * of every day, tens of millions of pairs for a few years in another currency.
 */
function dayRateSql(currencyKey: string): string {
  return `((select by_day from budget_rates) ->> (${currencyKey} || ':' || ${transactionDaySql('"transaction"')}))::numeric`;
}

/**
 * The household's category lines, each with what a budget row takes it by ({@link rowTakesLine}): its
 * category, its account, its budget month, and whether the budget counts it (`counted`). A line joins
 * the loan repayment its transaction is, if any, and the loan.
 *
 * A query reads these once, as a materialized `budget_lines`. Otherwise PostgreSQL can put the
 * transaction scan and split calculations inside a loop over every category. Two things keep a long
 * history fast:
 * - A line has its budget month, so a row finds its lines by equality. Comparing a line's date with
 *   the range of each row pairs it with every month of its category, over a million pairs for a few
 *   years.
 * - `counted` is a column, not a condition: from the condition, PostgreSQL can expect a single line,
 *   and then loops over every line for each row.
 */
function budgetLines(db: Kysely<SqlDatabase>, input: BudgetRowsInput) {
  // `unnest(array(...))`, not the plain subquery: PostgreSQL then always looks the keys up in a hash
  // table, and does not cost the scope's own lookups once per line, which can trigger JIT compilation.
  const counted = sql<boolean>`("category_line"."counts_as_spending" and "category_line"."transaction_key" in (
    select unnest(array(select counted_transaction."transaction_key" from "transaction" counted_transaction where ${countedTransaction(input, 'counted_transaction')}))))`;
  return db
    .selectFrom(categoryLines(input))
    .innerJoin('transaction', 'transaction.transaction_key', 'category_line.transaction_key')
    .leftJoin('loan_repayment_link', (join) =>
      join.onRef('loan_repayment_link.transaction_key', '=', 'transaction.transaction_key').on(sql<SqlBool>`${sql.raw(appliedRepaymentSql('loan_repayment_link', 'transaction'))}`))
    .leftJoin('loan', 'loan.loan_key', 'loan_repayment_link.loan_key')
    .select(['category_line.category_key', 'transaction.account_key', lineMonth(input).as('budget_month'), counted.as('counted')])
    // Saves working out the lines no row can take. A `case`, because PostgreSQL expects a date range
    // it has to look up to leave next to no transactions.
    .where(sql<SqlBool>`(case when "transaction"."installment_plan_key" is null then "transaction"."transaction_date" <@ ${rowDates(input)} else true end)`);
}

/**
 * A range of instants that holds every budget month of the rows measured. It reaches a month further
 * back than the first one's calendar month, where that budget month starts unless it starts on the 1st.
 */
function rowDates(input: BudgetRowsInput): RawBuilder<unknown> {
  if (input.month) {
    const { end, start } = budgetPeriodRange(input, input.month.year, input.month.month);
    return sql`tstzrange(${start}::timestamptz, ${end}::timestamptz)`;
  }
  const calendarMonth = sql`make_date("row"."year", "row"."month", 1)::timestamp`;
  return sql`(select tstzrange((min(${calendarMonth}) - interval '1 month') at time zone 'UTC', (max(${calendarMonth}) + interval '1 month') at time zone 'UTC')
    from "budget_template_category" "row" where ${anyOf('row.budget_template_category_key', input.templateKeys)})`;
}

/** The household's category lines (`category-lines.ts`) as the `category_line` table, in the budget's currency before any rate. */
function categoryLines(input: BudgetRowsInput) {
  return sql<{ appuser_settlement_amount: null | number; category_key: null | number; counts_as_spending: boolean; transaction_key: number }>`${sql.raw(categoryLinesSql(input.tenantKey, { amountInCurrencyKey: input.currency.currencyKey }))}`.as('category_line');
}

/**
 * Which transactions a budget counts (`transaction-scope.ts`): pending ones too (EXPIRED rows never
 * moved money), no hidden row, and no transfer between own accounts. Categories that are not
 * spending are left out line by line (`category_line.counts_as_spending`), so the row-level rule is
 * off here.
 *
 * An account counts in the months it is linked to whether or not it has been closed since, so
 * closing one changes no month's spending and no rollover. Only what looks ahead leaves a closed
 * account out: a new year does not link it (`budget-year.service.ts`), nor does the account picker
 * (`updateBudgetAccounts`), the forecast projects none of its recurring items
 * (`budget-forecast.service.ts`), and suggestions measure the open accounts only
 * (`budget-suggestions.service.ts`).
 */
export function budgetScope(input: Pick<BudgetRowsInput, 'filter' | 'members' | 'tenantKey' | 'viewerAppuserKey'>): TransactionScope {
  return {
    includeHidden: false, includeNonSpending: true, includeTransfers: false, memberCurrencyCode: input.filter?.memberCurrencyCode,
    members: input.members, merchantKeys: input.filter?.merchantKeys,
    statuses: 'not-expired', tenantKey: input.tenantKey, viewerAppuserKey: input.viewerAppuserKey,
  };
}

/**
 * Whether a budget counts the transaction in the table `alias`, in whichever row takes its lines
 * ({@link rowTakesLine}): in the budget's scope ({@link budgetScope}) and on one of its accounts.
 */
function countedTransaction(input: BudgetRowsInput, alias: string): RawBuilder<SqlBool> {
  const { dateRange, tagKeys } = input.filter ?? {};
  const date = budgetDateSql(alias);
  return sql<SqlBool>`(${anyOf(`${alias}.account_key`, input.accountKeys)}
    ${input.before ? sql`and ${sql.raw(date)} < ${input.before}` : sql``}
    ${dateRange ? sql`and ${transactionDateRangeExpression(date, dateRange)}` : sql``}
    ${tagKeys?.length ? sql`and exists (select 1 from "transaction_tag" budget_tag where budget_tag."transaction_key" = ${sql.ref(`${alias}.transaction_key`)}
      and budget_tag."tenant_key" = ${input.tenantKey} and ${anyOf('budget_tag.tag_key', tagKeys)})` : sql``}
    and ${transactionScopeExpression(alias, budgetScope(input))})`;
}

/**
 * Whether a budget row takes a line of `budget_lines`: a counted one in the row's category, in its
 * budget month (or in `input.month`). An annual view also asks that the row's month links the line's
 * account.
 */
function rowTakesLine(input: BudgetRowsInput): RawBuilder<SqlBool> {
  // The month a row counts, as `lineMonth` gives a line's.
  const rowMonth = input.month ? sql`${budgetMonthNumber(input.month)}` : sql`"budget_template_category"."year" * 100 + "budget_template_category"."month"`;
  return sql<SqlBool>`"budget_lines"."counted"
    and "budget_lines"."category_key" = "budget_template_category"."category_key"
    and "budget_lines"."budget_month" = ${rowMonth}
    ${input.period === 'annual' ? sql`and exists (
      select 1 from "budget_template_category" linked_row
      join "budget_template_category_accounts" link
        on link.budget_template_category_budget_template_category_key = linked_row.budget_template_category_key
      where linked_row.budget_key = "budget_template_category"."budget_key"
        and linked_row.year = "budget_template_category"."year"
        and linked_row.month = "budget_template_category"."month"
        and link.account_account_key = "budget_lines"."account_key"
    )` : sql``}`;
}

/**
 * The budget month `transaction` is in, as a `budgetMonthNumber`. Its days are the budget's
 * (`budgetMonthNumberSql`, from its start day), of the UTC calendar, stated rather than left to the
 * session's time zone, so a bank booking (stored at UTC midnight of its date,
 * `transaction-date-range.ts`) is in the month of its own date. A posted installment is dated by its
 * schedule ({@link budgetDateSql}).
 */
function lineMonth(input: BudgetRowsInput): RawBuilder<number> {
  return sql<number>`${sql.raw(budgetMonthNumberSql(budgetDateSql('transaction'), input.periodStartDay))}`;
}

function monthlyBudgetAmount(amount: string, recurrence: string) {
  return sql<number>`${sql.ref(amount)} * CASE ${sql.ref(recurrence)}
    WHEN 'MONTHLY_14' THEN 14 WHEN 'MONTHLY' THEN 12 WHEN 'QUARTERLY' THEN 4
    WHEN 'BI_ANNUALLY' THEN 2 ELSE 1 END / 12`;
}

/**
 * The instant a budget dates a transaction by, as a `timestamptz` SQL expression: its own date,
 * except for a posted installment of a plan (`services/installment/`), which counts in the month
 * of its schedule row's date, the day its statement charges it. A bank that dates every
 * installment on the original purchase day would otherwise put the whole purchase in one month.
 * Future installments are projections with no transaction, so no budget counts them.
 */
export function budgetDateSql(transactionAlias: string): string {
  const transaction = `"${transactionAlias}"`;
  return `(CASE WHEN ${transaction}."installment_plan_key" IS NULL OR ${unpostedTransactionSql(transactionAlias)}
    OR coalesce(${fundedSettlementAmountSql(transactionAlias)}, 0) = 0 THEN ${transaction}."transaction_date"
    ELSE COALESCE((select installment_row."scheduled_date"::timestamp AT TIME ZONE 'UTC' from "installment" installment_row
      where installment_row."installment_plan_key" = ${transaction}."installment_plan_key"
        and installment_row."installment_number" = ${transaction}."installment_number"
        and installment_row."deleted_at" is null), ${transaction}."transaction_date") END)`;
}

/**
 * A budget's category spending in the budget's currency, and how complete it is. Partners' rows in
 * another currency are converted at the rate of their day: the rows are first grouped by currency
 * and UTC day (one small query), the rates for those days loaded at once, and the spending query
 * multiplies each row by its day's rate. A loan repayment's interest and fees are in the loan's
 * currency and converted the same way. Rows with no converted amount, or no rate into the budget's
 * currency, are left out of the sums and counted in `completeness`.
 */
export async function getBudgetSpending(input: BudgetSpendingInput): Promise<BudgetSpending> {
  const db = sqlQuery(DI.em);
  const { rates, unconverted } = await loadBudgetRates(DI.em, db, input, false);
  const categories = (await buildBudgetSpendingQuery(db, input, rates).execute(db)).rows;
  return { categories, completeness: completenessFromCounts(input.currency.code, unconverted) };
}

/**
 * Each budget row's spending in the budget's currency, from the same query as a budget month
 * ({@link getBudgetSpending}), keyed by `budgetTemplateCategoryKey`. A row is incomplete when one of
 * its transactions has no converted amount, or no rate into the budget's currency (a loan
 * repayment's interest and fees need the loan currency's rate). A row the query does not return
 * (its category was deleted) spent nothing.
 */
export async function getBudgetRowSpending(input: BudgetRowsInput, em: EntityManager = DI.em): Promise<Map<number, BudgetRowSpending>> {
  const result = new Map<number, BudgetRowSpending>(input.templateKeys.map((key) => [key, { complete: true, spent: 0 }]));
  if (input.templateKeys.length === 0) return result;
  const db = sqlQuery(em);
  const { rates, unconverted } = await loadBudgetRates(em, db, input, true);
  for (const [key, spent] of await rowAmounts(db, input, rates)) result.set(key, { complete: true, spent });
  for (const { templateKey } of unconverted) {
    const row = result.get(Number(templateKey));
    if (row) row.complete = false;
  }
  return result;
}

/** Budget rows' spending and what it left out, over several rows at once ({@link measureBudgetRows}). */
export interface BudgetRowsMeasure {
  /** Each row's spending, keyed by `budgetTemplateCategoryKey`, as {@link getBudgetRowSpending} measures it. */
  spent: Map<number, number>;
  /** The transactions left out for want of a conversion, each counted once however many rows it is in. */
  unconverted: UnconvertedCount[];
}

/**
 * Budget rows' spending for a report over them (budget vs actual): each row's figure is the one its
 * budget month shows, and the transactions left out are counted as the month counts them.
 */
export async function measureBudgetRows(input: BudgetRowsInput): Promise<BudgetRowsMeasure> {
  const spent = new Map<number, number>(input.templateKeys.map((key) => [key, 0]));
  if (input.templateKeys.length === 0) return { spent, unconverted: [] };
  const db = sqlQuery(DI.em);
  const { rates, unconverted } = await loadBudgetRates(DI.em, db, input, false);
  for (const [key, amount] of await rowAmounts(db, input, rates)) spent.set(key, amount);
  return { spent, unconverted };
}

/** Each row's spending from the row query, keyed by `budgetTemplateCategoryKey`. */
async function rowAmounts(db: Kysely<SqlDatabase>, input: BudgetRowsInput, rates: BudgetDayRate[]): Promise<[number, number][]> {
  const rows = await buildRowSpendingQuery(db, input, rates, true).execute();
  // Postgres may send a key or a sum as text, depending on the driver's type parsers.
  return rows.map((row) => {
    const { budget_template_category_key: key, category_amount: spent } = row as unknown as { budget_template_category_key: number | string; category_amount: number | string };
    return [Number(key), Number(spent)];
  });
}

/**
 * The day rates the spending query needs, one per currency and UTC day, and the transactions it must
 * leave out: those with no converted amount, or no rate into the budget's currency. Counted per
 * budget row with `byRow`.
 */
async function loadBudgetRates(em: EntityManager, db: Kysely<SqlDatabase>, input: BudgetRowsInput, byRow: boolean) {
  const groups = await linesToConvert(db, input, byRow);
  const foreign = groups.filter((group): group is LinesToConvert & { currencyKey: number; day: string } => group.currencyKey != null && group.day != null);
  const rateFor = await loadDailyRates(em, input.currency.code, foreign, rateScope(input.tenantKey));
  const rates = new Map<string, BudgetDayRate>();
  const unconverted: LinesToConvert[] = groups.filter((group) => group.currencyKey == null);
  for (const group of foreign) {
    const rate = rateFor(group);
    if (rate == null) unconverted.push(group);
    else rates.set(`${group.currencyKey}:${group.day}`, { currencyKey: group.currencyKey, day: group.day, rate });
  }
  return { rates: [...rates.values()], unconverted };
}

/** Transactions whose lines need one currency's rate of one UTC day, or, with neither, that have no converted amount to multiply. */
interface LinesToConvert extends UnconvertedCount {
  /** Null for no converted amount; `currencyCode` is then the currency they settled in. */
  currencyKey: null | number;
  /** `YYYY-MM-DD`, {@link transactionDaySql}. */
  day: null | string;
  /** The budget row, when counted by row. */
  templateKey: null | number;
}

/**
 * The transactions the budget's rows count that their own amount does not settle, counted once per
 * currency and day (and per budget row with `byRow`):
 * - A matched repayment of a loan in another currency than the budget's: its interest and fees need
 *   that currency's rate. It counts by those only, never by its converted amount.
 * - Any other in another member currency, which needs its rate.
 * - Any other with no amount in the member's currency (`fxStatus` `missing`), which the sum reads as
 *   zero.
 */
async function linesToConvert(db: Kysely<SqlDatabase>, input: BudgetRowsInput, byRow: boolean): Promise<LinesToConvert[]> {
  const budgetCurrencyKey = input.currency.currencyKey;
  const isRepayment = sql`"loan_repayment_link"."loan_repayment_link_key" is not null`;
  const rateCurrency = sql<null | number>`(case when ${isRepayment} then nullif("loan"."currency_key", ${budgetCurrencyKey}::int)
    when ${sql.raw(needsRateSql('transaction', budgetCurrencyKey))} then "transaction"."appuser_currency_key" end)`;
  const templateKey = sql<null | number>`${byRow ? sql.ref('budget_template_category.budget_template_category_key') : sql`null::int`}`;
  const day = sql<null | string>`(case when not "budget_lines"."lacks_amount" then "budget_lines"."day" end)`;
  const rows = await db
    .with((cte) => cte('budget_lines').materialized(), () => budgetLines(db, input).select([
      'transaction.transaction_key', 'transaction.settlement_currency_key', rateCurrency.as('rate_currency_key'),
      sql<boolean>`(not (${isRepayment}) and "transaction"."appuser_settlement_amount" is null)`.as('lacks_amount'),
      sql<string>`${sql.raw(transactionDaySql('"transaction"'))}`.as('day'),
    ]))
    .selectFrom('budget_template_category')
    .innerJoin('budget_lines', (join) => join.on(rowTakesLine(input)))
    .leftJoin('currency', (join) => join.on(sql<SqlBool>`"currency"."currency_key" = coalesce("budget_lines"."rate_currency_key", "budget_lines"."settlement_currency_key")`))
    .select([
      templateKey.as('templateKey'), 'budget_lines.rate_currency_key as currencyKey', 'currency.code as currencyCode', day.as('day'),
      sql<string>`count(distinct "budget_lines"."transaction_key")`.as('transactions'),
    ])
    .where(anyOf('budget_template_category.budget_template_category_key', input.templateKeys))
    .where((eb) => eb.or([eb('budget_lines.rate_currency_key', 'is not', null), eb('budget_lines.lacks_amount', '=', true)]))
    .groupBy([templateKey, 'budget_lines.rate_currency_key', 'currency.code', day])
    .execute();
  return rows.map((row) => ({ ...row, currencyCode: row.currencyCode as null | string }));
}
