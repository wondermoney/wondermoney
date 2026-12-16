import { fromZonedTime } from 'date-fns-tz';
import { describe, expect, it } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { calendarDateRange, isInTransactionDateRange, type TransactionDateRange, transactionDateRangeSql } from '../transaction-date-range';

/*
 * A caller that buckets loaded rows by period must put each row on the day the query that loaded it
 * did: the JavaScript rule and the SQL one agree on every row, bank bookings (UTC midnight) and
 * rows with a time alike, on either side of UTC.
 */
describe('a transaction date range in JavaScript and in SQL', () => {
  const db = useTestDatabase();

  /** August on the calendar of `timeZone`. */
  const august = (timeZone: string) => calendarDateRange({ end: fromZonedTime('2026-09-01T00:00:00', timeZone), start: fromZonedTime('2026-08-01T00:00:00', timeZone) }, timeZone);
  const ranges: TransactionDateRange[] = [
    august('America/Sao_Paulo'),
    august('Asia/Tokyo'),
    august('UTC'),
    { from: new Date('2026-08-01T03:00:00Z'), to: new Date('2026-09-01T02:59:59.999Z') },
  ];
  const dates = [
    '2026-07-31T00:00:00Z', '2026-07-31T14:59:59.999Z', '2026-07-31T15:00:00Z', '2026-07-31T23:59:59.999Z',
    '2026-08-01T00:00:00Z', '2026-08-01T02:59:59.999Z', '2026-08-01T03:00:00Z', '2026-08-15T12:00:00Z',
    '2026-08-31T00:00:00Z', '2026-08-31T15:00:00Z', '2026-08-31T23:59:59.999Z',
    '2026-09-01T00:00:00Z', '2026-09-01T02:59:59.999Z', '2026-09-01T03:00:00Z',
  ].map((date) => new Date(date));

  it('agree on every row', async () => {
    const connection = db.em().getConnection();
    for (const range of ranges) {
      const condition = transactionDateRangeSql('probe.transaction_date', range)!;
      for (const date of dates) {
        const [stored] = await connection.execute<{ inside: boolean }[]>(`select ${condition.sql} as "inside" from (select ?::timestamptz as transaction_date) probe`, [...condition.params, date]);
        expect([range.timeZone, date.toISOString(), isInTransactionDateRange(date, range)]).toEqual([range.timeZone, date.toISOString(), stored!.inside]);
      }
    }
  });

  it('puts a bank booking on its own date west of UTC', () => {
    expect(isInTransactionDateRange(new Date('2026-08-01T00:00:00Z'), august('America/Sao_Paulo'))).toBe(true);
    expect(isInTransactionDateRange(new Date('2026-09-01T00:00:00Z'), august('America/Sao_Paulo'))).toBe(false);
  });
});
