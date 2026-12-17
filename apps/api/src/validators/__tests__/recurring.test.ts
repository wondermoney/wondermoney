import { describe, expect, it } from 'vitest';

import { updateRecurringSchema } from '../recurring';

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
