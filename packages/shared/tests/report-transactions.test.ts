import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  monthComparisonScope,
  monthKeyDateRange,
  parseTransactionReportScope,
  reportTransactionScope,
  spendingVsNormalScope,
  spendingVsNormalTone,
  subcategoryKeys,
  transactionReportScopeParams,
} from '../lib/report-transactions';

const NOVEMBER = { fromDate: '2026-11-01T00:00:00.000Z', toDate: '2026-11-30T23:59:59.999Z' };

/** Every filter a report page can have on at once. */
const FILTERS = {
  ...NOVEMBER,
  accountKeys: ['4', '5'],
  categoryKeys: ['17', '23'],
  currencyKey: 'USD',
  includePending: true,
  includeTransfers: true,
  memberKeys: ['8'],
  merchantKeys: ['9'],
  tagKeys: ['2', '3'],
  timezone: 'Europe/Lisbon',
};

describe('reportTransactionScope', () => {
  it('carries every filter the report applied', () => {
    expect(reportTransactionScope(FILTERS, 'out')).toEqual({
      ...NOVEMBER,
      accountKeys: ['4', '5'],
      categoryKeys: ['17', '23'],
      direction: 'out',
      excludeNonSpending: true,
      excludeTransfers: false,
      memberCurrency: 'USD',
      memberKeys: ['8'],
      merchantKeys: ['9'],
      statuses: ['BOOKED', 'PENDING'],
      tagKeys: ['2', '3'],
      timezone: 'Europe/Lisbon',
    });
  });

  it('counts posted rows and no transfers with the default switches', () => {
    const scope = reportTransactionScope(NOVEMBER);
    expect(scope?.statuses).toEqual(['BOOKED']);
    expect(scope?.excludeTransfers).toBe(true);
    expect(scope?.timezone).toBe('Europe/Lisbon');
  });

  it('has nothing to link to without a whole range', () => {
    expect(reportTransactionScope({ fromDate: NOVEMBER.fromDate })).toBeNull();
  });
});

describe('monthComparisonScope', () => {
  it('asks for the category in the whole month, with the report\'s other filters', () => {
    const scope = monthComparisonScope(FILTERS, { categoryKey: '17', month: '2026-07' });
    expect(scope).toEqual({
      ...reportTransactionScope(FILTERS, 'out'),
      categoryKeys: ['17'],
      fromDate: '2026-06-30T23:00:00.000Z',
      toDate: '2026-07-31T22:59:59.999Z',
    });
  });

  it('has no list for spending without a category', () => {
    expect(monthComparisonScope(NOVEMBER, { categoryKey: '-1', month: '2026-11' })).toBeNull();
  });
});

describe('spendingVsNormalScope', () => {
  const rows = [
    { categoryKey: '9', parentKey: null },
    { categoryKey: '10', parentKey: '9' },
    { categoryKey: '11', parentKey: '9' },
  ];
  // Takeaway (12) only got money back: it has no row, but its refund is in the parent's total.
  const children = subcategoryKeys(rows, [
    { categoryKey: 9, childCategory: [{ categoryKey: 10 }, { categoryKey: 11 }, { categoryKey: 12 }] },
    { categoryKey: 20, childCategory: null },
  ]);
  const read = { children, month: '2026-11', readAt: '2026-11-10T00:00:00.000Z' };

  it('asks for a top-level category with every subcategory in its total', () => {
    expect(spendingVsNormalScope(NOVEMBER, { ...read, categoryKey: '9' })?.categoryKeys).toEqual(['9', '10', '11', '12']);
    expect(spendingVsNormalScope(NOVEMBER, { ...read, categoryKey: '10' })?.categoryKeys).toEqual(['10']);
  });

  it('leaves out the filters the figure ignores and keeps the ones it uses', () => {
    expect(spendingVsNormalScope({ ...FILTERS, categoryKeys: [] }, { ...read, categoryKey: '10' })).toEqual({
      accountKeys: ['4', '5'],
      categoryKeys: ['10'],
      direction: undefined,
      excludeNonSpending: true,
      excludeTransfers: true,
      fromDate: '2026-11-01T00:00:00.000Z',
      memberCurrency: undefined,
      memberKeys: ['8'],
      merchantKeys: [],
      statuses: [],
      tagKeys: ['2', '3'],
      timezone: 'Europe/Lisbon',
      // The month so far: the figure stops at the moment it was read.
      toDate: '2026-11-10T00:00:00.000Z',
    });
  });

  it('covers the whole of a past month', () => {
    const scope = spendingVsNormalScope(NOVEMBER, { ...read, categoryKey: '9', readAt: '2026-12-24T10:00:00.000Z' });
    expect(scope?.toDate).toBe('2026-11-30T23:59:59.999Z');
  });

  it('asks only for the categories a category filter leaves in the total, never for all of them', () => {
    expect(spendingVsNormalScope({ ...NOVEMBER, categoryKeys: ['10'] }, { ...read, categoryKey: '9' })?.categoryKeys).toEqual(['10']);
    expect(spendingVsNormalScope({ ...NOVEMBER, categoryKeys: ['20'] }, { ...read, categoryKey: '9' })).toBeNull();
  });
});

describe('the link', () => {
  it('reads back as the scope it was made from', () => {
    const scope = reportTransactionScope(FILTERS, 'out');
    const params = transactionReportScopeParams(scope!);
    expect(params.member).toBe('8');
    // The member filter is the list's own.
    expect({ ...parseTransactionReportScope(params), memberKeys: ['8'] }).toEqual(scope);
  });

  it('is not a report\'s without its switches, whole dates or known statuses', () => {
    expect(parseTransactionReportScope({ ...NOVEMBER })).toBeNull();
    expect(parseTransactionReportScope({ ...NOVEMBER, statuses: 'EXPIRED' })).toBeNull();
    expect(parseTransactionReportScope({ fromDate: 'soon', statuses: 'BOOKED', toDate: NOVEMBER.toDate })).toBeNull();
  });

  it.each(['2026-02-31T04:00:00.000Z', '2026-13-01', '2026-11-01T25:00:00Z', '2026-11-01T10:00:00', '1793491200000'])(
    'refuses the date %s',
    (fromDate) => {
      expect(parseTransactionReportScope({ fromDate, statuses: 'BOOKED', toDate: '2027-11-30' })).toBeNull();
    },
  );

  it.each(['2026-11-01', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00.000+01:00', '2028-02-29'])('takes the date %s', (fromDate) => {
    expect(parseTransactionReportScope({ fromDate, statuses: 'BOOKED', toDate: '2029-11-30' })?.fromDate).toBe(fromDate);
  });

  it('drops values the API would refuse', () => {
    const scope = parseTransactionReportScope({
      ...NOVEMBER,
      accountKeys: '4,abc,-1,4,9007199254740992',
      direction: 'sideways',
      memberCurrency: 'dollars',
      statuses: ['BOOKED,BOOKED,NONSENSE', 'PENDING'],
      timezone: 'Middle/Earth',
    });
    expect(scope).toMatchObject({ accountKeys: ['4'], direction: undefined, memberCurrency: undefined, statuses: ['BOOKED'] });
    expect(scope).not.toHaveProperty('timezone');
  });
});

describe.each(['Pacific/Honolulu', 'America/St_Johns', 'UTC', 'Pacific/Tongatapu'])('monthKeyDateRange with the viewer in %s', (zone) => {
  let original: string | undefined;
  beforeEach(() => {
    original = process.env.TZ;
    process.env.TZ = zone;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it('is the month of the calendar asked for', () => {
    expect(monthKeyDateRange('2026-07', 'Europe/Lisbon')).toEqual({
      fromDate: '2026-06-30T23:00:00.000Z',
      toDate: '2026-07-31T22:59:59.999Z',
    });
    // The clocks go back on the 25th.
    expect(monthKeyDateRange('2026-10', 'Europe/Lisbon')).toEqual({
      fromDate: '2026-09-30T23:00:00.000Z',
      toDate: '2026-10-31T23:59:59.999Z',
    });
    expect(monthKeyDateRange('2026-12', 'Pacific/Tongatapu')).toEqual({
      fromDate: '2026-11-30T11:00:00.000Z',
      toDate: '2026-12-31T10:59:59.999Z',
    });
  });

  it('is the local month on the viewer\'s own calendar', () => {
    expect(monthKeyDateRange('2026-07', zone)).toEqual({
      fromDate: new Date(2026, 6, 1).toISOString(),
      toDate: new Date(2026, 6, 31, 23, 59, 59, 999).toISOString(),
    });
  });
});

describe('monthKeyDateRange', () => {
  it('starts a month whose first midnight the clocks skip, or have twice, at its first moment', () => {
    // Asuncion's clocks skipped midnight on 1 October 2023: the month starts at one o'clock.
    expect(monthKeyDateRange('2023-10', 'America/Asuncion').fromDate).toBe('2023-10-01T04:00:00.000Z');
    expect(monthKeyDateRange('2023-09', 'America/Asuncion').toDate).toBe('2023-10-01T03:59:59.999Z');
    // Havana's go back over it on 1 November 2026: the month starts at the first of the two.
    expect(monthKeyDateRange('2026-11', 'America/Havana').fromDate).toBe('2026-11-01T04:00:00.000Z');
  });
});

describe('spendingVsNormalTone', () => {
  it('is neutral without a baseline', () => {
    expect(spendingVsNormalTone(null)).toBe('none');
  });

  it('stands out only above 15% over normal', () => {
    expect([0.85, 0.86, 1, 1.15, 1.16, 1.5, 1.51].map(spendingVsNormalTone)).toEqual([
      'below', 'near', 'near', 'near', 'above', 'above', 'wellAbove',
    ]);
  });
});
