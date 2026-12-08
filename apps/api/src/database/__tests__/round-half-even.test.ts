import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { roundHalfEven, sqlQuery } from '@app/database/sql';
import { roundMoney } from '@utils/money';

/*
 * A value converted in SQL rounds as the API rounds it (`utils/money.ts`, half to even), so a
 * restored trade and the same trade entered by hand store the same converted amount.
 */
describe('rounding money in SQL', () => {
  const db = useTestDatabase();

  const rounded = async (value: string, scale: number) => {
    const { rows } = await sql<{ value: number }>`select ${roundHalfEven(sql`${value}::numeric`, scale)} as value`.execute(sqlQuery(db.em()));
    return rows[0]?.value;
  };

  it.each([
    ['11.36625', 4],
    ['11.36635', 4],
    ['-0.86415', 4],
    ['-0.86425', 4],
    ['0.86416', 4],
    ['2.5', 0],
    ['-3.5', 0],
    ['0.617283945', 8],
    ['10.5', 4],
  ])('rounds %s to %i decimals as the API does', async (value, scale) => {
    expect(await rounded(value, scale)).toBe(roundMoney(value, scale));
  });
});
