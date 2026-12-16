import type { EntityManager } from '@mikro-orm/postgresql';

import logger from '@utils/logger';

/**
 * One-off repair: links the budget rows stored without any account to the accounts their month's
 * other rows link.
 *
 * Adding a category to a budget once stored its rows (every month of the year, and of each later
 * year the budget had) with no linked accounts. A budget with any such row is kept out of budget
 * alerts and the budget-left email (`budget_account_unavailable` in `tenant-budget-eligibility.ts`)
 * until someone sets its accounts again. Adding a category now links each new row to its month's
 * accounts (`budgetMonthAccounts` in `controller/budget.ts`); this does the same for the rows stored
 * before. The budget page and the budget vs actual report already measure a month on the accounts
 * any of its rows link, so their figures do not change.
 *
 * - A row is repaired only when it links no account and another row of the same budget month links
 *   one. A month whose rows link no account is a budget without accounts, and stays one.
 * - The links are the month's links as stored (a closed or deleted account included, as adding a
 *   category reads them), limited to accounts of the budget's own household.
 * - Deleted budgets are left alone.
 * - With `apply`, one transaction per household; a household that fails is reported and left as it
 *   was. A second run finds nothing more to link.
 */
export interface BudgetRowLink {
  /** The accounts the row links once repaired (dry run: would link), ascending. */
  accountKeys: number[];
  budgetKey: number;
  budgetTemplateCategoryKey: number;
  month: number;
  year: number;
}

export interface HouseholdBudgetLinkReport {
  /** Why the household's run failed; nothing of it was written. */
  failure?: string;
  rows: BudgetRowLink[];
  tenantKey: number;
}

interface PlannedRow extends BudgetRowLink {
  tenantKey: number;
}

/** Plans, and with `apply` writes, the links for every household with such rows, or for one (`tenantKey`). Households with nothing to link are left out. */
export async function repairBudgetAccountLinks(em: EntityManager, options: { apply: boolean; tenantKey?: number }): Promise<HouseholdBudgetLinkReport[]> {
  const planned = await planLinks(em, options.tenantKey);
  const tenantKeys = [...new Set(planned.map((row) => row.tenantKey))];
  if (!options.apply) return tenantKeys.map((tenantKey) => ({ rows: rowsOf(planned, tenantKey), tenantKey }));

  const reports: HouseholdBudgetLinkReport[] = [];
  for (const tenantKey of tenantKeys) {
    try {
      const rows = await em.fork().transactional(async (tx) => {
        // Planned again inside the transaction, so what is written is what it reports.
        const householdRows = rowsOf(await planLinks(tx, tenantKey), tenantKey);
        await linkRows(tx, householdRows);
        return householdRows;
      });
      logger.info({ budgetKeys: [...new Set(rows.map((row) => row.budgetKey))], links: rows.map((row) => ({ accountKeys: row.accountKeys, budgetTemplateCategoryKey: row.budgetTemplateCategoryKey })), tenantKey }, 'budget-account-link-repair: linked budget rows to their month\'s accounts');
      reports.push({ rows, tenantKey });
    } catch (error) {
      reports.push({ failure: errorText(error), rows: [], tenantKey });
    }
  }
  return reports;
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown error';
  const { code } = error as { code?: unknown };
  if (typeof code === 'string') return `${error.name} (SQLSTATE ${code})`;
  return `${error.name}: ${error.message}`.slice(0, 300);
}

async function linkRows(em: EntityManager, rows: readonly BudgetRowLink[]): Promise<void> {
  const pairs = rows.flatMap((row) => row.accountKeys.map((accountKey) => [row.budgetTemplateCategoryKey, accountKey]));
  if (pairs.length === 0) return;
  await em.execute(
    `insert into "budget_template_category_accounts" ("budget_template_category_budget_template_category_key", "account_account_key")
     values ${pairs.map(() => '(?, ?)').join(', ')}
     on conflict do nothing`,
    pairs.flat(),
  );
}

async function planLinks(em: EntityManager, tenantKey: number | undefined): Promise<PlannedRow[]> {
  // Keys as the driver returns them: a bigint column comes back as a string.
  const rows = await em.execute<Record<keyof PlannedRow, (number | string)[] | number | string>[]>(
    `select row."budget_template_category_key" as "budgetTemplateCategoryKey", row."budget_key" as "budgetKey",
       row."year", row."month", budget."tenant_key" as "tenantKey",
       array_agg(distinct account."account_key" order by account."account_key") as "accountKeys"
     from "budget_template_category" row
     join "budget" budget on budget."budget_key" = row."budget_key" and budget."deleted_at" is null
     join "budget_template_category" sibling
       on sibling."budget_key" = row."budget_key" and sibling."year" = row."year" and sibling."month" = row."month"
     join "budget_template_category_accounts" link
       on link."budget_template_category_budget_template_category_key" = sibling."budget_template_category_key"
     join "account" account on account."account_key" = link."account_account_key" and account."tenant_key" = budget."tenant_key"
     where not exists (
         select 1 from "budget_template_category_accounts" own
         where own."budget_template_category_budget_template_category_key" = row."budget_template_category_key")
       ${tenantKey === undefined ? '' : 'and budget."tenant_key" = ?'}
     group by row."budget_template_category_key", row."budget_key", row."year", row."month", budget."tenant_key"
     order by budget."tenant_key", row."budget_key", row."year", row."month", row."budget_template_category_key"`,
    tenantKey === undefined ? [] : [tenantKey],
  );
  return rows.map((row) => ({
    accountKeys: (row.accountKeys as (number | string)[]).map(Number),
    budgetKey: Number(row.budgetKey),
    budgetTemplateCategoryKey: Number(row.budgetTemplateCategoryKey),
    month: Number(row.month),
    tenantKey: Number(row.tenantKey),
    year: Number(row.year),
  }));
}

function rowsOf(planned: readonly PlannedRow[], tenantKey: number): BudgetRowLink[] {
  return planned.filter((row) => row.tenantKey === tenantKey).map(({ tenantKey: _tenantKey, ...row }) => row);
}
