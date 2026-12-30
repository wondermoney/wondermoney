import { answerReport, matchesAnswer } from '@wondermoney/shared';
import { describe, expect, it } from 'vitest';

describe('credit for a spending report', () => {
  const month = { fromDate: new Date(2026, 6, 1).toISOString(), toDate: new Date(2026, 6, 31, 23, 59, 59, 999).toISOString() };
  it('requires all visible accounts, complete amounts and a matching month', () => {
    expect(answerReport(month, 18, 'EUR', false)).toBeUndefined();
    for (const extra of [
      { memberKeys: ['shared'] },
      { accountKeys: ['1'] },
      { includePending: true },
      { tagKeys: ['4'] },
      { includeTransfers: true },
      { categoryKeys: ['4'] },
      { merchantKeys: ['2'] },
      { currencyKey: 'USD' },
      { fromDate: new Date(2026, 5, 1).toISOString() },
    ]) {
      expect(answerReport({ ...month, ...extra }, 18, 'EUR', true)).toBeUndefined();
    }
    const report = answerReport(month, 18, 'EUR', true);
    if (!report) throw new Error('expected a monthly report');
    const summary = { account: null, categories: [], count: 1, currency: 'EUR', from: '2026-07-01', to: '2026-07-12', total: 18 };
    expect(matchesAnswer(report, summary)).toBe(true);
    expect(matchesAnswer({ ...report, total: 33 }, summary)).toBe(false);
    expect(matchesAnswer({ ...report, through: '2026-07-04' }, summary)).toBe(false);
    expect(matchesAnswer({ ...report, currency: 'USD' }, summary)).toBe(false);
  });
});
