import { describe, expect, it } from 'vitest';

import { formatSplitReport, parseSplitSharedMerchantsArgs } from '@app/database/scripts/split-shared-merchants';
import type { HouseholdMerchantSplitReport, SharedMerchantSplitReport } from '@service/transaction/household-merchant-split.service';

/*
 * The shared merchant split's command line: which households a run may touch, and what it prints.
 * It runs on the hosted instance, so a mistyped household must stop it, never widen it, and the
 * output names merchants by key only.
 */

describe('the shared merchant split command', () => {
  it('is a dry run over every household unless told otherwise', () => {
    expect(parseSplitSharedMerchantsArgs([])).toEqual({ apply: false });
    expect(parseSplitSharedMerchantsArgs(['--', '--tenant=12', '--apply'])).toEqual({ apply: true, tenantKey: 12 });
  });

  it.each([['--tenant=12', '--tenant=13'], ['--tenant=1e3'], ['--tenant=12abc'], ['--tenant= 12'], ['--tenant=-1'], ['--tenant=0'], ['--tenant='], ['--tenant=0x0c'], ['--aply']])('refuses %s', (...args) => {
    expect(() => parseSplitSharedMerchantsArgs(args)).toThrow();
  });

  const split: HouseholdMerchantSplitReport = { retired: [501], splits: [{ action: 'create', dismissals: 0, from: 501, mappings: 1, rules: 0, templates: 0, to: 9001, transactions: 4, votes: 2 }], tenantKey: 42, unnamed: [502] };
  const report: SharedMerchantSplitReport = {
    households: [
      split,
      { failure: 'DriverException (SQLSTATE 40001)', retired: [], splits: [], tenantKey: 43, unnamed: [] },
    ],
    unusedRetired: 7,
  };

  it('prints counts per household over every household, and the merchants of one household only when asked', () => {
    const all = formatSplitReport(report, { apply: false });
    expect(all).toContain('Household 42');
    expect(all).toContain('Household 43');
    expect(all).toContain('SQLSTATE 40001');
    expect(all).not.toContain('#501');
    expect(all).toContain('no name once normalized: 1');

    const one = formatSplitReport({ ...report, households: [split] }, { apply: true, tenantKey: 42 });
    expect(one).toContain('#501');
    expect(one).toContain('#9001');
    expect(one).toContain('#502');
  });
});
