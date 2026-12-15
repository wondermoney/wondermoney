/**
 * Finds, and with `--apply` removes, the Enable Banking transactions the sync stored more than once
 * before it stopped keying rows on `transaction_id`: a pending stored once per `transaction_id` beside
 * its booked version, a booked row stored under two ids, a booked row beside its never-promoted
 * pending. The rules are in `services/transaction/enable-banking-duplicate-plan.ts`, the repair in
 * `services/transaction/enable-banking-duplicate-repair.service.ts`.
 *
 * A dry run unless `--apply` is passed: it prints, per household, every group with the row it keeps
 * and the rows it would remove (amounts, dates, why), and the groups it leaves for a person to look
 * at. Run it, read it, then run it again with `--apply`. `--tenant=<key>` limits it to one household.
 * Applying twice changes nothing the second time.
 *
 * Usage: pnpm repair:enable-banking-duplicates [-- --tenant=<key>] [-- --apply]
 *        (in the api container: node dist/database/scripts/repair-enable-banking-duplicates.js [--tenant=<key>] [--apply])
 */
import { pathToFileURL } from 'node:url';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import type { DuplicateRowReport, HouseholdDuplicateReport } from '@service/transaction/enable-banking-duplicate-repair.service';

export interface RepairDuplicatesArgs {
  apply: boolean;
  tenantKey?: number;
}

export function formatReports(reports: HouseholdDuplicateReport[], args: RepairDuplicatesArgs): string {
  const affected = reports.filter((report) => report.groups.length > 0 || report.review.length > 0);
  const lines = [
    args.apply ? 'Enable Banking duplicate repair (applied)' : 'Enable Banking duplicate repair (dry run, nothing written; add --apply to repair)',
    `Households checked: ${reports.length}, with duplicates: ${affected.length}. Groups: ${sum(reports, (report) => report.groups.length)}, rows ${args.apply ? 'removed' : 'to remove'}: ${sum(reports, (report) => report.rowsRemoved)}, groups left for a look: ${sum(reports, (report) => report.review.length)}.`,
  ];
  for (const report of affected) {
    lines.push('', `Household ${report.tenantKey}: ${report.groups.length} group(s), ${report.rowsRemoved} row(s) ${args.apply ? 'removed' : 'to remove'}, ${report.review.length} left for a look`);
    for (const group of report.groups) {
      lines.push(`  account ${group.accountKey}, ${group.shape}`, `    keep    ${describe(group.keep)}`);
      for (const row of group.remove) lines.push(`    remove  ${describe(row)}`);
      lines.push(`    why     ${group.why}`);
    }
    for (const item of report.review) {
      lines.push(`  account ${item.accountKey}, needs a look (${item.reason}), left as it is`);
      for (const row of item.rows) lines.push(`    ${describe(row)}`);
    }
  }
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseRepairDuplicatesArgs(argv);
  const { repairEnableBankingDuplicates } = await import('@service/transaction/enable-banking-duplicate-repair.service');
  await connectDatabase();
  try {
    const reports = await repairEnableBankingDuplicates(DI.em.fork(), args);
    console.log(formatReports(reports, args));
    return reports;
  } finally {
    await closeDatabase();
  }
}

export function parseRepairDuplicatesArgs(args: string[]): RepairDuplicatesArgs {
  const parsed: RepairDuplicatesArgs = { apply: false };
  for (const arg of args) {
    if (arg === '--') continue;
    if (arg === '--apply') parsed.apply = true;
    else if (arg.startsWith('--tenant=')) {
      const tenantKey = Number(arg.slice('--tenant='.length));
      if (!Number.isInteger(tenantKey) || tenantKey <= 0) throw new Error(`--tenant must be a household key, got ${arg}`);
      parsed.tenantKey = tenantKey;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return parsed;
}

function describe(row: DuplicateRowReport): string {
  const edited = row.edited.length > 0 ? `, edited: ${row.edited.join(', ')}` : '';
  return `#${row.transactionKey} ${row.status} ${row.date ?? '-'} ${row.amount} ${row.currency}, keyed on ${row.id.replace('_', ' ')}${row.hidden ? ', hidden' : ''}${edited}`;
}

function sum(reports: HouseholdDuplicateReport[], of: (report: HouseholdDuplicateReport) => number): number {
  return reports.reduce((total, report) => total + of(report), 0);
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error('repair-enable-banking-duplicates failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
