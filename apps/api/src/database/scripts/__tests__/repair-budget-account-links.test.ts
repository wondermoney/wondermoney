import { describe, expect, it } from 'vitest';

import { formatBudgetLinkReport, parseRepairBudgetLinksArgs } from '@app/database/scripts/repair-budget-account-links';
import type { HouseholdBudgetLinkReport } from '@service/budget/budget-account-link-repair.service';

/*
 * The budget account link repair's command line: which households a run may touch, and what it
 * prints. It runs on the hosted instance, so a mistyped household must stop it, never widen it.
 */

describe('the budget account link repair command', () => {
  it('is a dry run over every household unless told otherwise', () => {
    expect(parseRepairBudgetLinksArgs([])).toEqual({ apply: false });
    expect(parseRepairBudgetLinksArgs(['--', '--tenant=12', '--apply'])).toEqual({ apply: true, tenantKey: 12 });
  });

  it.each([['--tenant=12', '--tenant=13'], ['--tenant=1e3'], ['--tenant=12abc'], ['--tenant=-1'], ['--tenant=0'], ['--tenant='], ['--aply']])('refuses %s', (...args) => {
    expect(() => parseRepairBudgetLinksArgs(args)).toThrow();
  });

  const household: HouseholdBudgetLinkReport = { rows: [{ accountKeys: [7, 8], budgetKey: 3, budgetTemplateCategoryKey: 501, month: 11, year: 2026 }, { accountKeys: [7, 8], budgetKey: 3, budgetTemplateCategoryKey: 502, month: 12, year: 2026 }], tenantKey: 42 };
  const reports: HouseholdBudgetLinkReport[] = [household, { failure: 'DriverException (SQLSTATE 40001)', rows: [], tenantKey: 43 }];

  it('prints counts per household over every household, and the rows of one household only when asked', () => {
    const all = formatBudgetLinkReport(reports, { apply: false });
    expect(all).toContain('Household 42: 1 budget(s), 2 row(s) to link');
    expect(all).toContain('SQLSTATE 40001');
    expect(all).not.toContain('#501');

    const one = formatBudgetLinkReport([household], { apply: true, tenantKey: 42 });
    expect(one).toContain('budget 3, 2026-11, row #501 -> accounts #7, #8');
    expect(one).toContain('2 row(s) linked');
  });
});
