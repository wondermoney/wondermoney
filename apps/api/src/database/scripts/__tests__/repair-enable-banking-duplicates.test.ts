import { describe, expect, it } from 'vitest';

import { formatReports, parseRepairDuplicatesArgs } from '@app/database/scripts/repair-enable-banking-duplicates';
import type { HouseholdDuplicateReport } from '@service/transaction/enable-banking-duplicate-repair.service';

/*
 * The duplicate repair's command line: which households a run may touch, and what it prints. It runs
 * on the hosted instance, so a mistyped household must stop it, never widen it.
 */

describe('the Enable Banking duplicate repair command', () => {
  it('is a dry run over every household unless told otherwise', () => {
    expect(parseRepairDuplicatesArgs([])).toEqual({ apply: false });
    expect(parseRepairDuplicatesArgs(['--', '--tenant=12', '--apply'])).toEqual({ apply: true, tenantKey: 12 });
  });

  it.each([['--tenant=12', '--tenant=13'], ['--tenant=1e3'], ['--tenant=12abc'], ['--tenant= 12'], ['--tenant=-1'], ['--tenant=0'], ['--tenant='], ['--tenant=0x0c'], ['--aply']])('refuses %s', (...args) => {
    expect(() => parseRepairDuplicatesArgs(args)).toThrow();
  });

  const report: HouseholdDuplicateReport = {
    accountsChecked: 1,
    failures: [{ accountKey: 9, error: 'Error: boom', step: 'transfer_matching' }],
    groups: [{ accountKey: 7, keep: { amount: '-30.00', currency: 'EUR', date: '2026-11-02', edited: [], hidden: false, id: 'entry_reference', status: 'BOOKED', transactionKey: 101 }, remove: [{ amount: '-30.00', currency: 'EUR', date: '2026-11-01', edited: [], hidden: false, id: 'transaction_id', status: 'PENDING', transactionKey: 100 }], shape: 'booked_beside_pending', why: 'why' }],
    review: [],
    rowsRemoved: 1,
    tenantKey: 42,
  };

  it('prints counts per household over every household, and the rows of one household only when asked', () => {
    const all = formatReports([report], { apply: false });
    expect(all).toContain('Household 42');
    expect(all).not.toContain('#100');
    expect(all).toContain('account 9 failed');

    const one = formatReports([report], { apply: false, tenantKey: 42 });
    expect(one).toContain('#100');
    expect(one).toContain('#101');
  });

  it('summarises groups left for a look by reason so dry-run counts show reconnect and post-promotion copies', () => {
    const sampleRow = report.groups[0]?.keep;
    if (!sampleRow) throw new Error('expected sample group');
    const withReview: HouseholdDuplicateReport = {
      ...report,
      review: [
        { accountKey: 7, reason: 'rows_unclear', rows: [sampleRow] },
        { accountKey: 7, reason: 'pending_listed_beside_booked', rows: [sampleRow] },
        { accountKey: 7, reason: 'rows_unclear', rows: [sampleRow] },
      ],
    };

    const output = formatReports([withReview], { apply: false });
    expect(output).toContain('Left for a look by reason: pending_listed_beside_booked=1, rows_unclear=2.');
  });

  it('counts merges by shape, and lists a reconnect copy with the times that prove it and no names', () => {
    const copy: HouseholdDuplicateReport = {
      ...report,
      failures: [],
      groups: [{
        accountKey: 7,
        keep: { amount: '-2.50', createdAt: '2026-11-20T10:02:00.000Z', currency: 'EUR', date: '2026-11-10', edited: [], hidden: false, id: 'content_hash', status: 'BOOKED', transactionKey: 201 },
        reconnectAt: '2026-11-20T10:00:00.000Z',
        remove: [{ amount: '-2.50', createdAt: '2026-11-10T18:00:00.000Z', currency: 'EUR', date: '2026-11-10', edited: [], hidden: false, id: 'content_hash', status: 'BOOKED', transactionKey: 200 }],
        shape: 'reconnect_copy',
        why: 'why',
      }, ...report.groups],
      rowsRemoved: 2,
    };

    expect(formatReports([copy], { apply: false })).toContain('Groups by shape: booked_beside_pending=1, reconnect_copy=1.');
    const one = formatReports([copy], { apply: false, tenantKey: 42 });
    expect(one).toContain('reconnect started 2026-11-20T10:00:00.000Z');
    expect(one).toMatch(/#201 .*stored 2026-11-20T10:02:00\.000Z/);
    expect(one).toMatch(/#200 .*stored 2026-11-10T18:00:00\.000Z/);
  });
});
