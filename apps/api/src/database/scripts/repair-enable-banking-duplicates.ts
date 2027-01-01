/**
 * Finds, and with `--apply` removes, the Enable Banking transactions the sync stored more than once
 * before it stopped keying rows on `transaction_id`: a pending stored once per `transaction_id` beside
 * its booked version, a booked row stored under two ids, a booked row beside its never-promoted
 * pending, and a booked row the first sync after a reconnect stored again under the account's new
 * identity (`reconnect_copy`). The rules are in `services/transaction/enable-banking-duplicate-plan.ts`, the repair in
 * `services/transaction/enable-banking-duplicate-repair.service.ts`.
 *
 * A dry run unless `--apply` is passed. Over every household it prints counts per household; with
 * `--tenant=<key>` (one household) every group with the row it keeps and the rows it would remove
 * (amounts, dates, why; for a reconnect copy, when each row was stored and when the reconnect started),
 * and the groups it leaves for a person to look at. Names and descriptions are never printed. Run it, read it, pause bank
 * syncs (stop the worker), then run it again with `--apply`. A second apply removes nothing more; the
 * groups left for a look are listed again. Exits 1 when an account failed.
 *
 * Usage: pnpm repair:enable-banking-duplicates [-- --tenant=<key>] [-- --apply]
 *        (in the api container: node dist/database/scripts/repair-enable-banking-duplicates.js [--tenant=<key>] [--apply])
 */
import { pathToFileURL } from 'node:url';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import { scriptFailure } from '@app/database/utils/script-failure';
import type { DuplicateRowReport, HouseholdDuplicateReport } from '@service/transaction/enable-banking-duplicate-repair.service';

export interface RepairDuplicatesArgs {
  apply: boolean;
  tenantKey?: number;
}

/**
 * The report. Without `--tenant`, per-household counts only (one line each); with it, every group
 * and every row left for a look, with keys, amounts and dates. Failures are always listed.
 */
export function formatReports(reports: HouseholdDuplicateReport[], args: RepairDuplicatesArgs): string {
  const affected = reports.filter((report) => report.groups.length > 0 || report.review.length > 0 || report.failures.length > 0);
  const removed = args.apply ? 'removed' : 'to remove';
  const reviewByReason = new Map<string, number>();
  const groupsByShape = new Map<string, number>();
  for (const report of reports) {
    for (const item of report.review) reviewByReason.set(item.reason, (reviewByReason.get(item.reason) ?? 0) + 1);
    for (const group of report.groups) groupsByShape.set(group.shape, (groupsByShape.get(group.shape) ?? 0) + 1);
  }
  const breakdown = (counts: Map<string, number>) => [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => `${key}=${count}`).join(', ');
  const lines = [
    args.apply ? 'Enable Banking duplicate repair (applied)' : 'Enable Banking duplicate repair (dry run, nothing written; add --apply to repair)',
    `Households checked: ${reports.length}, with duplicates: ${affected.length}. Groups: ${sum(reports, (report) => report.groups.length)}, rows ${removed}: ${sum(reports, (report) => report.rowsRemoved)}, groups left for a look: ${sum(reports, (report) => report.review.length)}, accounts failed: ${sum(reports, (report) => report.failures.length)}.`,
  ];
  if (groupsByShape.size > 0) lines.push(`Groups by shape: ${breakdown(groupsByShape)}.`);
  if (reviewByReason.size > 0) lines.push(`Left for a look by reason: ${breakdown(reviewByReason)}.`);
  if (affected.length > 0 && args.tenantKey === undefined) lines.push('', 'Per household (add --tenant=<key> for the groups and rows of one):');
  for (const report of affected) {
    const counts = `${report.groups.length} group(s), ${report.rowsRemoved} row(s) ${removed}, ${report.review.length} left for a look`;
    if (args.tenantKey === undefined) {
      lines.push(`  Household ${report.tenantKey}: ${counts}${report.failures.length > 0 ? `, ${report.failures.length} account(s) failed` : ''}`);
    } else {
      lines.push('', `Household ${report.tenantKey}: ${counts}`);
      for (const group of report.groups) {
        const stored = group.reconnectAt !== undefined;
        lines.push(`  account ${group.accountKey}, ${group.shape}${stored ? `, reconnect started ${group.reconnectAt}` : ''}`, `    keep    ${describe(group.keep, stored)}`);
        for (const row of group.remove) lines.push(`    remove  ${describe(row, stored)}`);
        lines.push(`    why     ${group.why}`);
      }
      for (const item of report.review) {
        lines.push(`  account ${item.accountKey}, needs a look (${item.reason}), left as it is`);
        for (const row of item.rows) lines.push(`    ${describe(row)}`);
      }
    }
    for (const failure of report.failures) lines.push(`    account ${failure.accountKey} failed (${failure.step}): ${failure.error}`);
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
    if (reports.some((report) => report.failures.length > 0)) process.exitCode = 1;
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
      const value = arg.slice('--tenant='.length);
      if (parsed.tenantKey !== undefined) throw new Error('--tenant may be given once');
      if (!/^\d+$/.test(value) || Number(value) <= 0 || !Number.isSafeInteger(Number(value))) throw new Error(`--tenant must be a household key (digits only), got ${arg}`);
      parsed.tenantKey = Number(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return parsed;
}

function describe(row: DuplicateRowReport, withStored = false): string {
  const edited = row.edited.length > 0 ? `, edited: ${row.edited.join(', ')}` : '';
  const stored = withStored && row.createdAt ? `, stored ${row.createdAt}` : '';
  return `#${row.transactionKey} ${row.status} ${row.date ?? '-'} ${row.amount} ${row.currency}, keyed on ${row.id.replace('_', ' ')}${stored}${row.hidden ? ', hidden' : ''}${edited}`;
}

function sum(reports: HouseholdDuplicateReport[], of: (report: HouseholdDuplicateReport) => number): number {
  return reports.reduce((total, report) => total + of(report), 0);
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error(...scriptFailure(error, 'repair-enable-banking-duplicates failed:'));
    process.exitCode = 1;
  });
}
