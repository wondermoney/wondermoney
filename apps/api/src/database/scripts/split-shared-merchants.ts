/**
 * Splits the merchants with no household, which bank sync and statement imports created before they
 * named merchants per household, into each household's own, and with `--apply` moves every
 * household's transactions, templates and rules (deleted ones too) onto them, with its members'
 * learned mappings, votes and rule-suggestion dismissals. Rows of a household that name another
 * household's merchant (sync and imports then matched merchants by exact name across households)
 * move the same way; that merchant and its own household's rows stay as they are. The rules are in `services/transaction/household-merchant-split.service.ts`.
 *
 * A dry run unless `--apply` is passed. Over every household it prints counts per household; with
 * `--tenant=<key>` (one household) every merchant it moves, by key. It never prints a merchant's
 * name: those are payees, often people. Upgrade the API and worker first, run it, read it, then run
 * it again with `--apply`. A second apply moves nothing more. Exits 1 when a household failed.
 *
 * Usage: pnpm split:shared-merchants [-- --tenant=<key>] [-- --apply]
 *        (in the api container: node dist/database/scripts/split-shared-merchants.js [--tenant=<key>] [--apply])
 */
import { pathToFileURL } from 'node:url';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import type { HouseholdMerchantSplitReport, MerchantSplit, SharedMerchantSplitReport } from '@service/transaction/household-merchant-split.service';

export interface SplitSharedMerchantsArgs {
  apply: boolean;
  tenantKey?: number;
}

const COUNTED = ['transactions', 'templates', 'rules', 'mappings', 'votes', 'dismissals'] as const;

/**
 * The report. Without `--tenant`, per-household counts only (one line each); with it, every merchant
 * it moves, by key. Failures are always listed. Never a merchant's name.
 */
export function formatSplitReport(report: SharedMerchantSplitReport, args: SplitSharedMerchantsArgs): string {
  const splits = report.households.flatMap((household) => household.splits);
  const failed = report.households.filter((household) => household.failure !== undefined);
  const moved = args.apply ? 'moved' : 'to move';
  const lines = [
    args.apply ? 'Shared merchant split (applied)' : 'Shared merchant split (dry run, nothing written; add --apply to split)',
    `Households: ${report.households.length}, failed: ${failed.length}. Shared merchants split: ${splits.length} (new household merchants: ${splits.filter((split) => split.action === 'create').length}, new and deleted because only deleted rows name them: ${splits.filter((split) => split.action === 'create_deleted').length}, merged into one the household had: ${splits.filter((split) => split.action === 'merge').length}).`,
    `Of those, merchants of another household, which stay as they are with that household's rows: ${splits.filter((split) => split.otherHousehold).length}.`,
    `Rows ${moved}: ${counts(splits)}.`,
    `Shared merchants ${args.apply ? 'retired' : 'to retire'}: ${report.households.reduce((total, household) => total + household.retired.length, 0)} no longer used${args.tenantKey === undefined ? `, ${report.unusedRetired} used by nothing` : ''}.`,
  ];
  const unnamed = report.households.reduce((total, household) => total + household.unnamed.length, 0);
  if (unnamed > 0) lines.push(`Shared merchants left as they are, with no name once normalized: ${unnamed}.`);
  const affected = report.households.filter((household) => household.splits.length > 0 || household.unnamed.length > 0 || household.failure !== undefined);
  if (affected.length > 0 && args.tenantKey === undefined) lines.push('', 'Per household (add --tenant=<key> for the merchants of one):');
  for (const household of affected) {
    if (args.tenantKey === undefined) {
      lines.push(`  Household ${household.tenantKey}: ${household.splits.length} merchant(s), ${counts(household.splits)}${household.unnamed.length > 0 ? `, ${household.unnamed.length} left with no name` : ''}${failure(household)}`);
      continue;
    }
    lines.push('', `Household ${household.tenantKey}: ${household.splits.length} merchant(s)${failure(household)}`);
    for (const split of household.splits) {
      const created = { create: ' (new)', create_deleted: ' (new, deleted)', merge: '' }[split.action];
      const to = split.to === null ? `a new merchant${split.action === 'create_deleted' ? ' (deleted)' : ''}` : `#${split.to}${created}`;
      lines.push(`  merchant #${split.from}${split.otherHousehold ? " (another household's)" : ''} -> ${to}: ${counts([split])}`);
    }
    if (household.retired.length > 0) lines.push(`  retired: ${household.retired.map((key) => `#${key}`).join(', ')}`);
    if (household.unnamed.length > 0) lines.push(`  left as they are, no name: ${household.unnamed.map((key) => `#${key}`).join(', ')}`);
  }
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseSplitSharedMerchantsArgs(argv);
  const { splitSharedMerchants } = await import('@service/transaction/household-merchant-split.service');
  await connectDatabase();
  try {
    const report = await splitSharedMerchants(DI.em.fork(), args);
    console.log(formatSplitReport(report, args));
    if (report.households.some((household) => household.failure !== undefined)) process.exitCode = 1;
    return report;
  } finally {
    await closeDatabase();
  }
}

export function parseSplitSharedMerchantsArgs(args: string[]): SplitSharedMerchantsArgs {
  const parsed: SplitSharedMerchantsArgs = { apply: false };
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

function counts(splits: MerchantSplit[]): string {
  return COUNTED.map((field) => `${field} ${splits.reduce((total, split) => total + split[field], 0)}`).join(', ');
}

function failure(household: HouseholdMerchantSplitReport): string {
  return household.failure === undefined ? '' : `, failed: ${household.failure}`;
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error('split-shared-merchants failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
