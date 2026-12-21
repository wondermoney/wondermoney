import { describe, expect, it } from 'vitest';

import { recurringIdParamSchema, recurringListSchema, updateRecurringSchema } from '../recurring';

describe('recurring request parameters', () => {
  it('only accepts a positive decimal series ID on reads and updates', () => {
    for (const recurringSeriesId of ['0x10', '1e2', [4], true, '9007199254740992']) {
      const params = { recurringSeriesId };
      expect(recurringIdParamSchema.safeParse({ params }).success).toBe(false);
      expect(updateRecurringSchema.safeParse({ body: { displayName: 'Rent' }, params }).success).toBe(false);
    }
    expect(recurringIdParamSchema.parse({ params: { recurringSeriesId: '4' } }).params.recurringSeriesId).toBe(4);
  });

  it('rejects a backwards list date range while allowing single-sided bounds', () => {
    const fromDate = '2026-03-02T00:00:00Z';
    const toDate = '2026-03-01T00:00:00Z';
    expect(recurringListSchema.safeParse({ query: { fromDate, toDate } }).success).toBe(false);
    expect(recurringListSchema.safeParse({ query: { fromDate } }).success).toBe(true);
    expect(recurringListSchema.safeParse({ query: { toDate } }).success).toBe(true);
  });
});

describe('recurring amount updates', () => {
  it.each(['expectedAmount', 'expectedAmountMin', 'expectedAmountMax'] as const)('only accepts decimal amounts or null for %s', (field) => {
    const parse = (value: unknown) => updateRecurringSchema.safeParse({
      body: { [field]: value },
      params: { recurringSeriesId: '4' },
    });
    for (const value of ['', ' ', false, true, '0x10']) {
      expect(parse(value).error?.issues[0]?.path).toEqual(['body', field]);
    }

    expect(parse('12.50').data?.body[field]).toBe(12.5);
    expect(parse(0).data?.body[field]).toBe(0);
    expect(parse(null).data?.body[field]).toBeNull();
  });
});

describe('recurring metadata updates', () => {
  const parse = (body: Record<string, unknown>) => updateRecurringSchema.safeParse({ body, params: { recurringSeriesId: '4' } });

  it('rejects category values that do not identify a category', () => {
    for (const categoryKey of [true, [2], '0x10', '2.5']) {
      expect(parse({ categoryKey }).error?.issues[0]?.path).toEqual(['body', 'categoryKey']);
    }
    expect(parse({ categoryKey: '2' }).data?.body.categoryKey).toBe(2);
    expect(parse({ categoryKey: null }).data?.body.categoryKey).toBeNull();
  });

  it('rejects whitespace-only names and trims nonempty names', () => {
    expect(parse({ displayName: '   ' }).error?.issues[0]?.path).toEqual(['body', 'displayName']);
    expect(parse({ displayName: '  Electricity  ' }).data?.body.displayName).toBe('Electricity');
  });
});
