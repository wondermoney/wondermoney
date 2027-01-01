/**
 * Finds, and with `--apply` links, the budget rows stored without any account by the old "add a
 * category to a budget" path, which kept those budgets out of budget alerts and the budget-left
 * email (`budget_account_unavailable`). Each row links the accounts its month's other rows link, as
 * adding a category now does; a month whose rows link no account is left as it is. The rules are in
 * `services/budget/budget-account-link-repair.service.ts`.
 *
 * A dry run unless `--apply` is passed. Over every household it prints counts per household; with
 * `--tenant=<key>` (one household) every row it links, by key, with its budget, month and accounts.
 * It never prints a name. Run it, read it, then run it again with `--apply`; every household's
 * applied links are also logged. A second apply links nothing more. Exits 1 when a household failed.
 *
 * Usage: pnpm repair:budget-account-links [-- --tenant=<key>] [-- --apply]
 *        (in the api container: node dist/database/scripts/repair-budget-account-links.js [--tenant=<key>] [--apply])
 */
import { pathToFileURL } from 'node:url';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import { scriptFailure } from '@app/database/utils/script-failure';
import type { HouseholdBudgetLinkReport } from '@service/budget/budget-account-link-repair.service';

export interface RepairBudgetLinksArgs {
  apply: boolean;
  tenantKey?: number;
}

/** The report. Without `--tenant`, per-household counts only; with it, every row. Failures are always listed. */
export function formatBudgetLinkReport(reports: HouseholdBudgetLinkReport[], args: RepairBudgetLinksArgs): string {
  const linked = args.apply ? 'linked' : 'to link';
  const budgets = (report: HouseholdBudgetLinkReport) => new Set(report.rows.map((row) => row.budgetKey)).size;
  const failed = reports.filter((report) => report.failure !== undefined);
  const lines = [
    args.apply ? 'Budget account link repair (applied)' : 'Budget account link repair (dry run, nothing written; add --apply to link)',
    `Households with rows to link: ${reports.length}, failed: ${failed.length}. Budgets: ${reports.reduce((total, report) => total + budgets(report), 0)}, rows ${linked}: ${reports.reduce((total, report) => total + report.rows.length, 0)}.`,
  ];
  if (reports.length > 0 && args.tenantKey === undefined) lines.push('', 'Per household (add --tenant=<key> for the rows of one):');
  for (const report of reports) {
    const counts = `${budgets(report)} budget(s), ${report.rows.length} row(s) ${linked}`;
    if (args.tenantKey === undefined) lines.push(`  Household ${report.tenantKey}: ${counts}`);
    else {
      lines.push('', `Household ${report.tenantKey}: ${counts}`);
      for (const row of report.rows) {
        lines.push(`  budget ${row.budgetKey}, ${row.year}-${String(row.month).padStart(2, '0')}, row #${row.budgetTemplateCategoryKey} -> accounts ${row.accountKeys.map((key) => `#${key}`).join(', ')}`);
      }
    }
    if (report.failure !== undefined) lines.push(`    household ${report.tenantKey} failed, nothing of it written: ${report.failure}`);
  }
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseRepairBudgetLinksArgs(argv);
  const { repairBudgetAccountLinks } = await import('@service/budget/budget-account-link-repair.service');
  await connectDatabase();
  try {
    const reports = await repairBudgetAccountLinks(DI.em.fork(), args);
    console.log(formatBudgetLinkReport(reports, args));
    if (reports.some((report) => report.failure !== undefined)) process.exitCode = 1;
    return reports;
  } finally {
    await closeDatabase();
  }
}

export function parseRepairBudgetLinksArgs(args: string[]): RepairBudgetLinksArgs {
  const parsed: RepairBudgetLinksArgs = { apply: false };
  for (const arg of args) {
    if (arg === '--') continue;
    if (arg === '--apply') parsed.apply = true;
    else if (arg.startsWith('--tenant=')) {
      const value = arg.slice('--tenant='.length);
      if (parsed.tenantKey !== undefined) throw new Error('--tenant may be given once');
      if (!/^\d+$/.test(value) || Number(value) <= 0 || !Number.isSafeInteger(Number(value))) throw new Error(`--tenant must be a household key (digits only), got ${arg}`);
      parsed.tenantKey = Number(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return parsed;
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error(...scriptFailure(error, 'repair-budget-account-links failed:'));
    process.exitCode = 1;
  });
}
