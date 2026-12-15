import type { EntityManager } from '@mikro-orm/postgresql';
import Big from 'big.js';

import { DI } from '@app/database/di';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { rateScope } from '@service/currency/exchange-rate';
import { transactionAttributionSql } from '@service/household/member-attribution';
import { appliedRepaymentSql } from '@service/loan/loan-repayment-validity';
import { loadDailyRates, transactionDaySql } from '@service/reports/report-currency';
import { categoryLinesSql } from '@service/transaction/category-lines';
import { netOfReimbursementsSql, reimbursedAmountsSql } from '@service/transaction/reimbursement-sql';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';
import { buildEffectiveAmountSql } from '@utils/account-amounts';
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
  rateDay: null | string;
  recipientCurrencyCode: string;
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
   * The member's budget rows of one budget month per budget (`selector`), each with the days that
   * month covers. The member's own budgets only (those they created), and never a personal budget
   * of someone else: a personal budget reaches its owner alone. Each row with rollover on carries `amountAvailable`: its budget plus last month's
   * rollover.
   */
  async loadBudgetAllocations(appuserKey: number, selector: BudgetMonthSelector): Promise<BudgetAllocationRow[]> {
    const budgets = await this.em.getConnection().execute<{ budgetKey: number; periodStartDay: number }[]>(
      `select budget."budget_key" as "budgetKey", budget."period_start_day" as "periodStartDay"
       from "budget" budget where budget."appuser_key" = ? and budget."deleted_at" is null
         and (budget."owner_appuser_key" is null or budget."owner_appuser_key" = ?)
       order by budget."budget_key"`,
      [appuserKey, appuserKey],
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
         category."category_key" as "categoryKey", category."name" as "categoryName",
         category."owner_appuser_key" as "categoryOwnerAppuserKey", category."is_system_category" as "categorySystem",
         parent."category_key" as "parentCategoryKey", parent."name" as "parentCategoryName",
         parent."owner_appuser_key" as "parentCategoryOwnerAppuserKey", parent."is_system_category" as "parentCategorySystem",
         currency."code" as "currencyCode", account."account_key" as "accountKey",
         account."tenant_key" as "accountTenantKey",
         account."account_owner_appuser_key" as "accountOwnerAppuserKey",
         account."closed" as "accountClosed", (account."deleted_at" is not null) as "accountDeleted"
       from "budget" budget
       join "budget_template_category" template on template."budget_key" = budget."budget_key"
       join "category" category on category."category_key" = template."category_key"
       left join "category" parent on parent."category_key" = category."parent_category_category_key"
       join "currency" currency on currency."currency_key" = budget."currency_key"
       left join "budget_template_category_accounts" pivot
         on pivot."budget_template_category_budget_template_category_key" = template."budget_template_category_key"
       left join "account" account on account."account_key" = pivot."account_account_key"
       where budget."appuser_key" = ? and budget."deleted_at" is null
         and (budget."owner_appuser_key" is null or budget."owner_appuser_key" = ?)
         and (budget."budget_key", template."year", template."month") in (${months.map(() => '(?, ?, ?)').join(', ')})
         and (template."amount_budgeted" > 0 or template."rollover_enabled")
         and category."deleted_at" is null and category."parent_category_category_key" is not null and parent."deleted_at" is null
         and not exists (select 1 from "category" child where child."parent_category_category_key" = category."category_key" and child."deleted_at" is null)
         and (category."is_system_category" = true or category."owner_appuser_key" = ?)
         and (parent."is_system_category" = true or parent."owner_appuser_key" = ?)
       order by budget."budget_key", template."budget_template_category_key", account."account_key"`,
      [appuserKey, appuserKey, ...months.flatMap((budget) => [budget.budgetKey, budget.year, budget.month]), appuserKey, appuserKey],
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
          appuserKey: { appuserKey },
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

  async loadTransactions(appuserKey: number, tenantKey: number, range: InstantRange): Promise<TransactionAggregationRow[]> {
    const rows = await this.em.getConnection().execute<StoredAggregationRow[]>(
      `select
         tx."transaction_key" as "transactionKey", tx."transaction_date" as "transactionDate",
         tx."appuser_key" as "appuserKey", tx."tenant_key" as "tenantKey",
         transaction_type."name" as "transactionType",
         -- The user-currency amount: an edit writes its converted value here, while
         -- edited_settlement_amount is in the account's currency. Net of reimbursement links,
         -- as the category lines are (category-lines.ts).
         ${netOfReimbursementsSql('tx', buildEffectiveAmountSql('tx'), 'reimbursed.reimbursed_amount')}::text as "effectiveAmount",
         account."account_key" as "accountKey", account."tenant_key" as "accountTenantKey",
         account."account_owner_appuser_key" as "accountOwnerAppuserKey", account."closed" as "accountClosed",
         (account."deleted_at" is not null) as "accountDeleted",
         ${transactionAttributionSql('tx', 'account', tenantKey)} as "attribution",
         -- One row per category line: a split transaction's lines, or an unsplit one's assignment.
         line."appuser_transaction_category_key" as "assignmentKey", line."transaction_split_key" as "splitKey",
         line."appuser_settlement_amount"::text as "lineAmount",
         line."appuser_key" as "assignmentAppuserKey", false as "assignmentDeleted",
         line."counts_as_spending" as "countsAsSpending",
         category."category_key" as "categoryKey", category."name" as "categoryName",
         category."owner_appuser_key" as "categoryOwnerAppuserKey", (category."deleted_at" is not null) as "categoryDeleted",
         category."is_system_category" as "categorySystem",
         exists (select 1 from "category" child where child."parent_category_category_key" = category."category_key" and child."deleted_at" is null) as "categoryHasActiveChildren",
         parent."category_key" as "parentCategoryKey", parent."name" as "parentCategoryName",
         (parent."deleted_at" is not null) as "parentCategoryDeleted",
         parent."owner_appuser_key" as "parentCategoryOwnerAppuserKey", parent."is_system_category" as "parentCategorySystem",
         loan."loan_repayment_link_key" as "loanLinkKey", loan."tenant_key" as "loanLinkTenantKey",
         loan."linked_by_appuser_key" as "loanLinkedByAppuserKey", (loan."deleted_at" is not null) as "loanLinkDeleted",
         (loan."interest_amount" + loan."fee_amount")::text as "loanCost",
         loan_currency."code" as "loanCurrencyCode", recipient_currency."code" as "recipientCurrencyCode",
         ${transactionDaySql('tx')} as "rateDay"
       from "transaction" tx
       join "account" account on account."account_key" = tx."account_key"
       join "appuser" recipient on recipient."appuser_key" = tx."appuser_key"
       join "currency" recipient_currency on recipient_currency."currency_key" = recipient."currency_key"
       left join "transaction_type" transaction_type on transaction_type."transaction_type_key" = tx."transaction_type_key"
       left join ${reimbursedAmountsSql(tenantKey)} reimbursed on reimbursed.transaction_key = tx."transaction_key"
       left join ${categoryLinesSql(tenantKey)} line on line."transaction_key" = tx."transaction_key"
       left join "category" category on category."category_key" = line."category_key"
       left join "category" parent on parent."category_key" = category."parent_category_category_key"
       left join "loan_repayment_link" loan on loan."transaction_key" = tx."transaction_key" and ${appliedRepaymentSql('loan', 'tx')}
       left join "loan" loan_definition on loan_definition."loan_key" = loan."loan_key" and loan_definition."tenant_key" = tx."tenant_key"
       left join "currency" loan_currency on loan_currency."currency_key" = loan_definition."currency_key"
       where tx."appuser_key" = ? and tx."tenant_key" = ?
         and tx."transaction_date" >= ? and tx."transaction_date" < ?
         and tx."deleted_at" is null and tx."hidden" = false
         -- An EXPIRED row never settled (a dropped pending, or a rejected/cancelled bank row
         -- retracted by the sync), so it is no spending. PENDING still counts: it is money committed.
         and ${notExpiredTransactionSql('tx')}
         and account."tenant_key" = ? and account."account_owner_appuser_key" = ?
         and account."closed" = false and account."deleted_at" is null
       order by tx."transaction_key", line."appuser_transaction_category_key", line."transaction_split_key", loan."loan_repayment_link_key"`,
      [appuserKey, tenantKey, range.start, range.end, tenantKey, appuserKey],
    );
    if (rows.length === 0) return [];
    const targetCurrency = rows[0]!.recipientCurrencyCode;
    const rates = await loadDailyRates(this.em, targetCurrency, rows.flatMap((row) =>
      row.loanCost != null && !row.loanLinkDeleted && row.loanLinkTenantKey === tenantKey && row.loanLinkedByAppuserKey === appuserKey
        ? [{ currencyCode: row.loanCurrencyCode, day: row.rateDay }]
        : [],
    ), rateScope(tenantKey));
    return rows.map(({ loanCost, loanCurrencyCode, rateDay, recipientCurrencyCode: _recipientCurrencyCode, ...row }) => {
      const rate = loanCurrencyCode == null ? null : rates({ currencyCode: loanCurrencyCode, day: rateDay });
      const loanCostAmount = loanCost == null || loanCurrencyCode == null || rate == null
        ? null
        : Money.convert(Money.of(loanCost, loanCurrencyCode), { rate, to: targetCurrency }).amount.toString();
      return { ...row, loanCostAmount, transactionDate: normalizeTransactionDate(row.transactionDate) };
    });
  }
}

function normalizeTransactionDate(value: Date | null | string): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
