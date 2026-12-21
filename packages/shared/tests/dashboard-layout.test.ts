import { describe, expect, it } from 'vitest';

import {
  DASHBOARD_SECTION_IDS,
  dashboardLayoutForGoals,
  defaultDashboardLayout,
  mergeDashboardLayout,
  moveDashboardSection,
  setDashboardSectionHidden,
  type DashboardLayoutEntry,
} from '../lib/dashboard-layout';

const ids = (layout: readonly DashboardLayoutEntry[]) => layout.map((entry) => entry.id);
const visible = (layout: readonly DashboardLayoutEntry[]) =>
  layout.filter((entry) => !entry.hidden).map((entry) => entry.id);

describe('mergeDashboardLayout', () => {
  it('renders every section, visible, in the default order when nothing is saved', () => {
    expect(mergeDashboardLayout()).toEqual(defaultDashboardLayout());
    expect(mergeDashboardLayout([])).toEqual(defaultDashboardLayout());
    expect(mergeDashboardLayout(null)).toEqual(defaultDashboardLayout());
  });

  it('keeps the saved order and visibility', () => {
    const merged = mergeDashboardLayout([
      { id: 'net-worth', hidden: false },
      { id: 'loans', hidden: false },
      { id: 'this-month', hidden: true },
      { id: 'latest-transactions', hidden: false },
      { id: 'balance-sheet', hidden: true },
      { id: 'cashflow', hidden: false },
    ]);

    expect(ids(merged)).toEqual([
      'net-worth',
      'loans',
      'this-month',
      'latest-transactions',
      'balance-sheet',
      'cashflow',
      'insights',
      'credit-cards',
    ]);
    expect(visible(merged)).toEqual(['net-worth', 'loans', 'latest-transactions', 'cashflow', 'insights', 'credit-cards']);
  });

  it('drops ids this release cannot render', () => {
    const merged = mergeDashboardLayout([
      { id: 'net-worth', hidden: false },
      { id: 'insights', hidden: false },
      { id: 'review-status', hidden: true },
      { id: 'cashflow', hidden: false },
    ]);

    expect(ids(merged)).toEqual([
      'net-worth',
      'insights',
      'cashflow',
      'this-month',
      'credit-cards',
      'balance-sheet',
      'loans',
      'latest-transactions',
    ]);
  });

  it('appends sections missing from a saved layout, visible', () => {
    const merged = mergeDashboardLayout([
      { id: 'net-worth', hidden: false },
      { id: 'cashflow', hidden: true },
    ]);

    expect(ids(merged)).toEqual([
      'net-worth',
      'cashflow',
      'insights',
      'this-month',
      'credit-cards',
      'balance-sheet',
      'loans',
      'latest-transactions',
    ]);
    expect(merged.find((entry) => entry.id === 'this-month')?.hidden).toBe(false);
  });

  it('adds the credit cards section, visible, to a layout saved before it existed', () => {
    // Every section the previous release shipped, rearranged and partly hidden.
    const saved: DashboardLayoutEntry[] = [
      { id: 'net-worth', hidden: false },
      { id: 'latest-transactions', hidden: false },
      { id: 'insights', hidden: true },
      { id: 'this-month', hidden: false },
      { id: 'balance-sheet', hidden: false },
      { id: 'cashflow', hidden: true },
      { id: 'loans', hidden: false },
    ];

    const merged = mergeDashboardLayout(saved);

    expect(merged.slice(0, saved.length)).toEqual(saved);
    expect(merged[merged.length - 1]).toEqual({ id: 'credit-cards', hidden: false });
    expect(merged).toHaveLength(saved.length + 1);
  });

  it('keeps the first of a duplicated id', () => {
    const merged = mergeDashboardLayout([
      { id: 'net-worth', hidden: false },
      { id: 'loans', hidden: true },
      { id: 'cashflow', hidden: false },
      { id: 'loans', hidden: false },
    ]);

    expect(ids(merged)).toEqual([
      'net-worth',
      'loans',
      'cashflow',
      'insights',
      'this-month',
      'credit-cards',
      'balance-sheet',
      'latest-transactions',
    ]);
    expect(merged.find((entry) => entry.id === 'loans')?.hidden).toBe(true);
  });

  it('keeps net worth first and visible even when the saved layout disagrees', () => {
    const merged = mergeDashboardLayout([
      { id: 'cashflow', hidden: false },
      { id: 'net-worth', hidden: true },
    ]);

    expect(merged[0]).toEqual({ id: 'net-worth', hidden: false });
  });

  it('treats a non-boolean hidden flag as visible', () => {
    const merged = mergeDashboardLayout([
      { id: 'net-worth', hidden: false },
      { id: 'loans', hidden: 'yes' as unknown as boolean },
    ]);

    expect(merged.find((entry) => entry.id === 'loans')?.hidden).toBe(false);
  });

  it('covers every shipped section id', () => {
    expect(ids(defaultDashboardLayout())).toEqual([...DASHBOARD_SECTION_IDS]);
  });
});

describe('moveDashboardSection', () => {
  it('moves a section one place up or down', () => {
    const layout = defaultDashboardLayout();

    expect(ids(moveDashboardSection(layout, 'cashflow', 'up'))).toEqual([
      'net-worth',
      'insights',
      'this-month',
      'credit-cards',
      'cashflow',
      'balance-sheet',
      'loans',
      'latest-transactions',
    ]);
    expect(ids(moveDashboardSection(layout, 'this-month', 'down'))).toEqual([
      'net-worth',
      'insights',
      'credit-cards',
      'this-month',
      'balance-sheet',
      'cashflow',
      'loans',
      'latest-transactions',
    ]);
  });

  it('refuses to move net worth, or any section above it', () => {
    const layout = defaultDashboardLayout();

    expect(ids(moveDashboardSection(layout, 'net-worth', 'down'))).toEqual(ids(layout));
    expect(ids(moveDashboardSection(layout, 'insights', 'up'))).toEqual(ids(layout));
  });

  it('does nothing at the ends or for an unknown id', () => {
    const layout = defaultDashboardLayout();

    expect(ids(moveDashboardSection(layout, 'latest-transactions', 'down'))).toEqual(ids(layout));
    expect(ids(moveDashboardSection(layout, 'review-status', 'up'))).toEqual(ids(layout));
  });
});

describe('setDashboardSectionHidden', () => {
  it('hides and shows a section', () => {
    const hidden = setDashboardSectionHidden(defaultDashboardLayout(), 'loans', true);
    expect(hidden.find((entry) => entry.id === 'loans')?.hidden).toBe(true);

    const shown = setDashboardSectionHidden(hidden, 'loans', false);
    expect(shown.find((entry) => entry.id === 'loans')?.hidden).toBe(false);
  });

  it('never hides net worth', () => {
    const layout = setDashboardSectionHidden(defaultDashboardLayout(), 'net-worth', true);
    expect(layout.find((entry) => entry.id === 'net-worth')?.hidden).toBe(false);
  });
});

describe('dashboardLayoutForGoals', () => {
  const hidden = (layout: readonly DashboardLayoutEntry[]) =>
    layout.filter((entry) => entry.hidden).map((entry) => entry.id);

  it.each([
    [
      'credit_card',
      ['net-worth', 'credit-cards', 'this-month', 'latest-transactions', 'cashflow', 'insights', 'balance-sheet', 'loans'],
      ['balance-sheet'],
    ],
    [
      'spending',
      ['net-worth', 'this-month', 'latest-transactions', 'cashflow', 'credit-cards', 'insights', 'balance-sheet', 'loans'],
      ['balance-sheet'],
    ],
    [
      'budget',
      ['net-worth', 'this-month', 'cashflow', 'latest-transactions', 'credit-cards', 'insights', 'balance-sheet', 'loans'],
      ['balance-sheet'],
    ],
    [
      'investments_net_worth',
      ['net-worth', 'balance-sheet', 'insights', 'cashflow', 'this-month', 'credit-cards', 'loans', 'latest-transactions'],
      [],
    ],
    [
      'financial_freedom',
      ['net-worth', 'balance-sheet', 'cashflow', 'insights', 'this-month', 'credit-cards', 'loans', 'latest-transactions'],
      [],
    ],
  ])('leads with what %s asks for, below net worth', (goal, order, hiddenIds) => {
    const layout = dashboardLayoutForGoals([goal]);

    expect(ids(layout)).toEqual(order);
    expect(hidden(layout)).toEqual(hiddenIds);
  });

  it('lists every section once, with net worth first and visible', () => {
    for (const goal of ['credit_card', 'spending', 'budget', 'investments_net_worth', 'financial_freedom']) {
      const layout = dashboardLayoutForGoals([goal]);
      expect([...ids(layout)].sort()).toEqual([...DASHBOARD_SECTION_IDS].sort());
      expect(layout[0]).toEqual({ id: 'net-worth', hidden: false });
    }
  });

  it('is already the layout it renders, so Customize home shows it unchanged', () => {
    const layout = dashboardLayoutForGoals(['credit_card']);
    expect(mergeDashboardLayout(layout)).toEqual(layout);
  });

  it("takes the first goal's lead sections, then the second goal's that are not listed yet", () => {
    expect(ids(dashboardLayoutForGoals(['credit_card', 'investments_net_worth']))).toEqual([
      'net-worth',
      'credit-cards',
      'this-month',
      'latest-transactions',
      'cashflow',
      'balance-sheet',
      'insights',
      'loans',
    ]);
    expect(ids(dashboardLayoutForGoals(['budget', 'spending']))).toEqual([
      'net-worth',
      'this-month',
      'cashflow',
      'latest-transactions',
      'credit-cards',
      'insights',
      'balance-sheet',
      'loans',
    ]);
  });

  it('hides a section only when every chosen goal hides it', () => {
    expect(hidden(dashboardLayoutForGoals(['credit_card', 'investments_net_worth']))).toEqual([]);
    expect(hidden(dashboardLayoutForGoals(['investments_net_worth', 'credit_card']))).toEqual([]);
    expect(hidden(dashboardLayoutForGoals(['spending', 'budget']))).toEqual(['balance-sheet']);
    expect(hidden(dashboardLayoutForGoals(['credit_card', 'all_in_one']))).toEqual([]);
  });

  it('writes nothing for all_in_one, exploring, no goal or only goals it does not know', () => {
    expect(dashboardLayoutForGoals([])).toEqual([]);
    expect(dashboardLayoutForGoals(['all_in_one'])).toEqual([]);
    expect(dashboardLayoutForGoals(['exploring'])).toEqual([]);
    expect(dashboardLayoutForGoals(['all_in_one', 'exploring'])).toEqual([]);
    expect(dashboardLayoutForGoals(['retire_early'])).toEqual([]);
  });

  it('ignores goals it does not know and goals given twice', () => {
    expect(dashboardLayoutForGoals(['retire_early', 'credit_card'])).toEqual(dashboardLayoutForGoals(['credit_card']));
    expect(dashboardLayoutForGoals(['credit_card', 'credit_card'])).toEqual(dashboardLayoutForGoals(['credit_card']));
  });

  it('leads with the other goal when one of two arranges nothing', () => {
    expect(ids(dashboardLayoutForGoals(['exploring', 'budget']))).toEqual(ids(dashboardLayoutForGoals(['budget'])));
  });
});
