import type { EntityManager } from '@mikro-orm/postgresql';
import Big from 'big.js';

import { DI } from '@app/database/di';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { rateScope } from '@service/currency/exchange-rate';
import { transactionAttributionSql } from '@service/household/member-attribution';
import { appliedRepaymentSql } from '@service/loan/loan-repayment-validity';
import { amountInCurrencySql, loadDailyRates, needsRateSql, transactionDaySql } from '@service/reports/report-currency';
import { categoryLinesSql, hasSpendingLineSql } from '@service/transaction/category-lines';
import { netOfReimbursementsSql, reimbursedAmountsSql } from '@service/transaction/reimbursement-sql';
import { calendarDateRange } from '@service/transaction/transaction-date-range';
import { transactionScopeSql } from '@service/transaction/transaction-scope';
import { Money } from '@utils/money';

import { money } from './aggregation-classifier';
import type { InstantRange } from './aggregation-periods';
import type { BudgetAllocationRow, BudgetMonthSelector, TenantAggregationRepository, TransactionAggregationRow } from './aggregation-types';
import { budgetMonthOf, budgetPeriodRange } from './budget-period';
import type { RolloverMonthResult } from './budget-rollover';
import { loadBudgetRollover, monthlyPlan } from './budget-rollover.service';
import { type BudgetRowSpending, getBudgetRowSpending } from './spending';
import { uniqueAllocations } from './tenant-budget-eligibility';

type StoredAggregationRow = Omit<TransactionAggregationRow, 'loanCostAmount' | 'transactionDate'> & {
  loanCost: null | string;
  loanCurrencyCode: null | string;
  memberCurrencyCode: null | string;
  needsRate: boolean;
  rateDay: null | string;
  transactionDate: Date | null | string;
};

export class MikroOrmTenantAggregationRepository implements TenantAggregationRepository {
  private get em(): EntityManager {
    return this.injectedEm ?? DI.em;
  }

  constructor(private readonly injectedEm?: EntityManager) {}

  async hasActiveMembership(appuserKey: number, tenantKey: number): Promise<boolean> {
    const row = await this.em.getConnection().execute<{ present: number }>(
      `select 1 as "present"
       from "appuser_tenant" membership
       join "appuser" owner on owner."appuser_key" = membership."appuser_key"
       where membership."appuser_key" = ? and membership."tenant_key" = ?
         and membership."record_active" = true and membership."deleted_at" is null
         and owner."record_active" = true and owner."deleted_at" is null
       limit 1`,
      [appuserKey, tenantKey],
      'get',
    );
    return (row as undefined | { present: number })?.present === 1;
  }

  /**
   * The rows of one budget month per budget (`selector`) of every budget of the household the
   * member sees, whoever created it: the household's, and their own personal ones, never another
   * member's personal budget (`budget-visibility.ts`). Each row carries the days that month covers,
   * and with rollover on `amountAvailable`: its budget plus last month's rollover and the
   * month's adjustment. Only the rows the budget page shows: a subcategory with no live
   * subcategories of its own, of this household or a system one.
   */
  async loadBudgetAllocations(appuserKey: number, tenantKey: number, selector: BudgetMonthSelector): Promise<BudgetAllocationRow[]> {
    const budgets = await this.em.getConnection().execute<{ budgetKey: number; periodStartDay: number }[]>(
      `select budget."budget_key" as "budgetKey", budget."period_start_day" as "periodStartDay"
       from "budget" budget where budget."tenant_key" = ? and budget."deleted_at" is null
         and (budget."owner_appuser_key" is null or budget."owner_appuser_key" = ?)
       order by budget."budget_key"`,
      [tenantKey, appuserKey],
    );
    const months = budgets.map((budget) => ({ ...budget, ...('day' in selector ? budgetMonthOf(budget, selector.day) : selector) }));
    if (months.length === 0) return [];

    const rows = await this.em.getConnection().execute<(Omit<BudgetAllocationRow, 'period'> & { recurrency: null | string })[]>(
      `select
         budget."budget_key" as "budgetKey", budget."name" as "budgetName",
         template."budget_template_category_key" as "budgetTemplateCategoryKey",
         template."year" as "year", template."month" as "month",
         template."amount_budgeted"::text as "amountBudgeted",
         template."recurrency",
         category."category_key" as "categoryKey", category."name" as "categoryName", category."is_system_category" as "isSystemCategory",
         parent."category_key" as "parentCategoryKey", parent."name" as "parentCategoryName", parent."is_system_category" as "parentIsSystemCategory",
         currency."code" as "currencyCode", account."account_key" as "accountKey",
         account."tenant_key" as "accountTenantKey", (account."deleted_at" is not null) as "accountDeleted"
       from "budget" budget
       join "budget_template_category" template on template."budget_key" = budget."budget_key"
       join "category" category on category."category_key" = template."category_key"
       left join "category" parent on parent."category_key" = category."parent_category_category_key"
       join "currency" currency on currency."currency_key" = budget."currency_key"
       left join "budget_template_category_accounts" pivot
         on pivot."budget_template_category_budget_template_category_key" = template."budget_template_category_key"
       left join "account" account on account."account_key" = pivot."account_account_key"
       where budget."tenant_key" = ? and budget."deleted_at" is null
         and (budget."owner_appuser_key" is null or budget."owner_appuser_key" = ?)
         and (budget."budget_key", template."year", template."month") in (${months.map(() => '(?, ?, ?)').join(', ')})
         and (template."amount_budgeted" > 0 or template."rollover_enabled")
         and category."deleted_at" is null and category."parent_category_category_key" is not null and parent."deleted_at" is null
         and not exists (select 1 from "category" child where child."parent_category_category_key" = category."category_key" and child."deleted_at" is null)
         and (category."tenant_key" = ? or category."tenant_key" is null)
         and (parent."tenant_key" = ? or parent."tenant_key" is null)
       order by budget."budget_key", template."budget_template_category_key", account."account_key"`,
      [tenantKey, appuserKey, ...months.flatMap((budget) => [budget.budgetKey, budget.year, budget.month]), tenantKey, tenantKey],
    );
    const rollover = new Map<number, RolloverMonthResult>();
    for (const budget of months) {
      if (!rows.some((row) => row.budgetKey === budget.budgetKey)) continue;
      for (const [key, amount] of await loadBudgetRollover(this.em, { budgetKeys: [budget.budgetKey], month: budget.month, viewerAppuserKey: appuserKey, year: budget.year })) rollover.set(key, amount);
    }
    const periods = new Map(months.map((budget) => [budget.budgetKey, budgetPeriodRange(budget, budget.year, budget.month)]));
    return rows.map(({ recurrency, ...row }) => {
      const carry = rollover.get(row.budgetTemplateCategoryKey);
      const allocation = { ...row, amountBudgeted: new Big(monthlyPlan(Number(row.amountBudgeted), recurrency)).toFixed(4), period: periods.get(row.budgetKey)! };
      return carry === undefined ? allocation : {
        ...allocation, amountAvailable: money(new Big(carry.available)), rolloverIncomplete: carry.rolledOverIncomplete,
      };
    });
  }

  /** Use the budget's own account set, currency and dates, exactly as its month view reads them. */
  async loadBudgetSpending(allocations: readonly BudgetAllocationRow[], { appuserKey, before, tenantKey }: { appuserKey: number; before?: Date; tenantKey: number }): Promise<ReadonlyMap<number, BudgetRowSpending>> {
    const groups = Map.groupBy(uniqueAllocations(allocations), (row) => row.budgetKey);
    if (groups.size === 0) return new Map();
    const templates = await this.em.find(BudgetTemplateCategory, {
      $or: [...groups.values()].map(([row]) => ({
        budgetKey: {
          $or: [{ ownerAppuserKey: null }, { ownerAppuserKey: { appuserKey } }],
          budgetKey: row!.budgetKey,
          deletedAt: undefined,
          tenantKey: { tenantKey },
        },
        month: row!.month,
        year: row!.year,
      })),
    }, { filters: false, populate: ['accounts', 'budgetKey.currencyKey'] });

    const results = await Promise.all([...Map.groupBy(templates, (template) => template.budgetKey.budgetKey)].map(([budgetKey, rows]) => {
      const { budgetKey: budget } = rows[0]!;
      return getBudgetRowSpending({
        accountKeys: [...new Set(rows.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)))],
        before,
        currency: budget.currencyKey,
        periodStartDay: budget.periodStartDay,
        templateKeys: groups.get(budgetKey)!.map((row) => row.budgetTemplateCategoryKey),
        tenantKey,
        viewerAppuserKey: appuserKey,
      }, this.em);
    }));
    return new Map(results.flatMap((result) => [...result]));
  }

  /**
   * The category lines of every transaction the member sees in the household on the days of `range`
   * (on the calendar of `timeZone`), whoever made or categorized it: the reports' rows
   * (`transaction-scope.ts`: the household, the accounts the member sees, never a hidden, deleted or
   * EXPIRED row). Transfers are kept for the classifier to count and leave out. Amounts are in the
   * member's currency, as a report shows them: a row settled in it at its settlement amount, any
   * other at the rate of its day, and a loan repayment's interest and fees likewise from the loan's
   * currency; with no rate the amount is null.
   *
   * `tagKeys` marks the rows carrying any of them (`hasTag`, as `buildTagWhere` reads the links)
   * and leaves none out: a report compares the tagged rows, and counts its past months by them all.
   */
  async loadTransactions(appuserKey: number, tenantKey: number, range: InstantRange, timeZone: string, tagKeys: readonly number[] = []): Promise<TransactionAggregationRow[]> {
    const [viewer] = await this.em.getConnection().execute<{ code: string; currencyKey: number }[]>(
      `select currency."currency_key" as "currencyKey", currency."code" as "code"
       from "appuser" viewer join "currency" currency on currency."currency_key" = viewer."currency_key"
       where viewer."appuser_key" = ?`,
      [appuserKey],
    );
    if (!viewer) return [];
    const scope = transactionScopeSql('tx', {
      dateRange: calendarDateRange(range, timeZone),
      includeHidden: false,
      includeNonSpending: true,
      includeTransfers: true,
      statuses: 'not-expired',
      tenantKey,
      viewerAppuserKey: appuserKey,
    });
    const hasTagSql = tagKeys.length === 0 ? '' : `exists (
           select 1 from "transaction_tag" link where link."transaction_key" = tx."transaction_key"
             and link."tenant_key" = ? and link."tag_key" in (${tagKeys.map(() => '?').join(', ')})
         ) as "hasTag",`;
    const rows = await this.em.getConnection().execute<StoredAggregationRow[]>(
      `select ${hasTagSql}
         tx."transaction_key" as "transactionKey", tx."transaction_date" as "transactionDate",
         tx."tenant_key" as "tenantKey", transaction_type."name" as "transactionType",
         -- The amount as a total in the member's currency reads it before any rate (the settlement
         -- amount when settled in it), net of reimbursement links as the category lines are
         -- (category-lines.ts). "needsRate": it is in another member's currency.
         ${netOfReimbursementsSql('tx', amountInCurrencySql('tx', viewer.currencyKey), 'reimbursed.reimbursed_amount')}::text as "effectiveAmount",
         ${needsRateSql('tx', viewer.currencyKey)} as "needsRate", member_currency."code" as "memberCurrencyCode",
         account."account_key" as "accountKey", account."tenant_key" as "accountTenantKey",
         (account."deleted_at" is not null) as "accountDeleted",
         ${transactionAttributionSql('tx', 'account', tenantKey)} as "attribution",
         -- One row per category line: a split transaction's lines, or an unsplit one's assignment.
         line."appuser_transaction_category_key" as "assignmentKey", line."transaction_split_key" as "splitKey",
         line."appuser_settlement_amount"::text as "lineAmount", false as "assignmentDeleted",
         line."counts_as_spending" as "countsAsSpending", ${hasSpendingLineSql('tx', tenantKey)} as "hasSpendingLine",
         category."category_key" as "categoryKey", category."name" as "categoryName", category."is_system_category" as "isSystemCategory",
         (category."deleted_at" is not null) as "categoryDeleted",
         parent."category_key" as "parentCategoryKey", parent."name" as "parentCategoryName", parent."is_system_category" as "parentIsSystemCategory",
         (parent."deleted_at" is not null) as "parentCategoryDeleted",
         loan."loan_repayment_link_key" as "loanLinkKey", loan."tenant_key" as "loanLinkTenantKey",
         (loan."deleted_at" is not null) as "loanLinkDeleted",
         (loan."interest_amount" + loan."fee_amount")::text as "loanCost", loan_currency."code" as "loanCurrencyCode",
         ${transactionDaySql('tx')} as "rateDay"
       from "transaction" tx
       join "account" account on account."account_key" = tx."account_key"
       left join "currency" member_currency on member_currency."currency_key" = tx."appuser_currency_key"
       left join "transaction_type" transaction_type on transaction_type."transaction_type_key" = tx."transaction_type_key"
       left join ${reimbursedAmountsSql(tenantKey)} reimbursed on reimbursed.transaction_key = tx."transaction_key"
       left join ${categoryLinesSql(tenantKey, { amountInCurrencyKey: viewer.currencyKey })} line on line."transaction_key" = tx."transaction_key"
       left join "category" category on category."category_key" = line."category_key"
         and (category."tenant_key" = ? or category."tenant_key" is null)
       left join "category" parent on parent."category_key" = category."parent_category_category_key"
         and (parent."tenant_key" = ? or parent."tenant_key" is null)
       left join "loan_repayment_link" loan on loan."transaction_key" = tx."transaction_key" and ${appliedRepaymentSql('loan', 'tx')}
       left join "loan" loan_definition on loan_definition."loan_key" = loan."loan_key" and loan_definition."tenant_key" = tx."tenant_key"
       left join "currency" loan_currency on loan_currency."currency_key" = loan_definition."currency_key"
       where ${scope.sql}
       order by tx."transaction_key", line."appuser_transaction_category_key", line."transaction_split_key", loan."loan_repayment_link_key"`,
      [...(tagKeys.length === 0 ? [] : [tenantKey, ...tagKeys]), tenantKey, tenantKey, ...scope.params],
    );
    if (rows.length === 0) return [];
    const countedLoanCost = (row: StoredAggregationRow) => row.loanCost != null && !row.loanLinkDeleted && row.loanLinkTenantKey === tenantKey;
    const rates = await loadDailyRates(this.em, viewer.code, rows.flatMap((row) => [
      ...(row.needsRate ? [{ currencyCode: row.memberCurrencyCode, day: row.rateDay }] : []),
      ...(countedLoanCost(row) ? [{ currencyCode: row.loanCurrencyCode, day: row.rateDay }] : []),
    ]), rateScope(tenantKey));
    return rows.map(({ loanCost, loanCurrencyCode, memberCurrencyCode, needsRate, rateDay, ...row }) => {
      const rate = needsRate ? rates({ currencyCode: memberCurrencyCode, day: rateDay }) : 1;
      // A row that needs no rate is read in the viewer's currency already (`amountInCurrencySql`).
      const from = needsRate && memberCurrencyCode != null ? memberCurrencyCode : viewer.code;
      const inViewerCurrency = (amount: null | string | undefined) => (amount == null || rate == null ? null : money(Money.convert(Money.of(amount, from), { rate, to: viewer.code }).amount));
      const loanRate = loanCurrencyCode == null ? null : rates({ currencyCode: loanCurrencyCode, day: rateDay });
      const loanCostAmount = loanCost == null || loanCurrencyCode == null || loanRate == null
        ? null
        : Money.convert(Money.of(loanCost, loanCurrencyCode), { rate: loanRate, to: viewer.code }).amount.toString();
      return {
        ...row,
        effectiveAmount: inViewerCurrency(row.effectiveAmount),
        lineAmount: inViewerCurrency(row.lineAmount),
        loanCostAmount,
        transactionDate: normalizeTransactionDate(row.transactionDate),
      };
    });
  }
}

function normalizeTransactionDate(value: Date | null | string): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
