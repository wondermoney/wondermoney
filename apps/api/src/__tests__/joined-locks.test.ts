import { describe, expect, it } from 'vitest';

import { locksJoinedRows } from '@app/__tests__/__helpers__/joined-locks';

const joined = 'from "budget" as "b0" inner join "category" as "c1" on "b0"."category_key" = "c1"."category_key"';

describe('a query that locks the rows it joins', () => {
  it.each([
    `select "b0".* ${joined} where "b0"."budget_key" = ? for update`,
    `select "b0".* ${joined} for no key update skip locked`,
    `select "b0".* ${joined} for share`,
    `select "b0".* ${joined} for key share nowait`,
    `select "b0".* ${joined} for update of "b0", "c1"`,
    `update budget set name = '' where budget_key in (select b0.budget_key ${joined} limit 1 for update)`,
    `with picked as (select b0.budget_key ${joined} for update) select * from picked`,
  ])('is found: %s', (sql) => {
    expect(locksJoinedRows(sql)).toBe(true);
  });

  it.each([
    `select "b0".* ${joined}`,
    `select "b0".* ${joined} for update of "b0"`,
    `select b0.* ${joined} for update of b0 skip locked`,
    // Named by hand, so meant.
    `select b0.* ${joined} for update of b0, c1`,
    'select * from budget where budget_key = ? for update',
    `select * from budget where budget_key in (select b0.budget_key ${joined}) for update`,
    `select * from budget where name = 'we join (for update) it''s' order by 1`,
    `update budget set name = '' from (select 1 ${joined}) as picked`,
  ])('is left alone: %s', (sql) => {
    expect(locksJoinedRows(sql)).toBe(false);
  });
});
