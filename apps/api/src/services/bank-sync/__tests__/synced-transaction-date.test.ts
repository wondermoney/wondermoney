import { describe, expect, it } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { AccountType } from '@entity/AccountType';

import { isCardAccount, syncedTransactionDate, syncedTransactionDates } from '../synced-transaction-date';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('syncedTransactionDate', () => {
  describe('on a credit-card account', () => {
    const card = { card: true };

    it('is the operation date (transaction_date), not the day the bank booked the row', () => {
      expect(syncedTransactionDate({ bookingDate: '2026-11-28', transactionDate: '2026-11-03', valueDate: '2026-12-10' }, card)).toEqual(day('2026-11-03'));
    });

    it('takes the earlier of the booking and value dates when the bank sends no operation date', () => {
      expect(syncedTransactionDate({ bookingDate: '2026-11-28', valueDate: '2026-11-04' }, card)).toEqual(day('2026-11-04'));
      expect(syncedTransactionDate({ bookingDate: '2026-11-05', valueDate: '2026-12-10' }, card)).toEqual(day('2026-11-05'));
      expect(syncedTransactionDate({ bookingDate: '2026-11-05' }, card)).toEqual(day('2026-11-05'));
    });

    it('skips an operation date that is not a date', () => {
      expect(syncedTransactionDate({ bookingDate: '2026-11-05', transactionDate: 'not-a-date' }, card)).toEqual(day('2026-11-05'));
    });

    it('is no date at all when the row has none', () => {
      expect(Number.isNaN(syncedTransactionDate({}, card).getTime())).toBe(true);
    });
  });

  describe('on any other account', () => {
    const other = { card: false };

    it('is the booking date, then the value date, then the operation date', () => {
      expect(syncedTransactionDate({ bookingDate: '2026-11-28', transactionDate: '2026-11-03', valueDate: '2026-11-27' }, other)).toEqual(day('2026-11-28'));
      expect(syncedTransactionDate({ transactionDate: '2026-11-03', valueDate: '2026-11-27' }, other)).toEqual(day('2026-11-27'));
      expect(syncedTransactionDate({ transactionDate: '2026-11-03' }, other)).toEqual(day('2026-11-03'));
    });

    it('uses the value date when the booking date is blank', () => {
      expect(syncedTransactionDate({ bookingDate: '', transactionDate: '2026-11-03', valueDate: '2026-11-27' }, other)).toEqual(day('2026-11-27'));
    });

    it('uses the operation date when the booking and value dates are unusable', () => {
      expect(syncedTransactionDate({ bookingDate: 'invalid', transactionDate: '2026-11-03', valueDate: ' ' }, other)).toEqual(day('2026-11-03'));
    });

    it('returns an invalid date when no date is usable', () => {
      expect(Number.isNaN(syncedTransactionDate({ bookingDate: '', valueDate: 'invalid' }, other).getTime())).toBe(true);
    });
  });
});

describe('syncedTransactionDates', () => {
  it('holds the date under both rules on a card account, so a row stored under either is still recognised', () => {
    expect(syncedTransactionDates({ bookingDate: '2026-11-28', transactionDate: '2026-11-03' }, { card: true })).toEqual([day('2026-11-03'), day('2026-11-28')]);
  });

  it('keeps only the operation date as a match when the old card sync rejected the booking date', () => {
    expect(syncedTransactionDates({ bookingDate: '', transactionDate: '2026-11-03', valueDate: '2026-11-27' }, { card: true })).toEqual([day('2026-11-03')]);
  });

  it('holds only the booking-first date on any other account', () => {
    expect(syncedTransactionDates({ bookingDate: '2026-11-28', transactionDate: '2026-11-03' }, { card: false })).toEqual([day('2026-11-28')]);
  });
});

describe('isCardAccount', () => {
  it('is true only for an account typed as a credit card', () => {
    expect(isCardAccount({ accountTypeKey: entityFixture(AccountType, { accountTypeKey: 3, description: 'CREDIT_CARD' }) })).toBe(true);
    expect(isCardAccount({ accountTypeKey: entityFixture(AccountType, { accountTypeKey: 1, description: 'CHECKING' }) })).toBe(false);
    expect(isCardAccount({ accountTypeKey: undefined })).toBe(false);
  });
});
