import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';

const mocks = vi.hoisted(() => ({ find: vi.fn(), spent: new Map<number, number>() }));

vi.mock('@app/database/di', () => ({
  DI: { em: { find: mocks.find } },
}));
vi.mock('@validators/parser', () => ({
  zParse: vi.fn((_schema: unknown, req: unknown) => Promise.resolve(req)),
}));
// Each budget row's spending is the budget page's query (`spending.ts`), keyed by row.
vi.mock('@service/budget/spending', () => ({
  measureBudgetRows: ({ templateKeys }: { templateKeys: number[] }) =>
    Promise.resolve({ spent: new Map(templateKeys.map((key) => [key, mocks.spent.get(key) ?? 0])), unconverted: [] }),
}));

import { getBudgetVsActualReport } from '../budgetVsActual';

const makeRequest = (query: Record<string, unknown> = {}) =>
  ({ query, tenant: { tenantKey: 113 }, user: { appuserKey: 71, currencyKey: { code: 'EUR' } } }) as unknown as Request;

const makeResponse = () => ({ json: vi.fn() }) as unknown as Response;

let nextTemplateKey = 1;
const makeTemplate = (overrides: Record<string, unknown> = {}) => ({
  accounts: { getItems: () => [{ accountKey: 5 }] },
  amountBudgeted: 100,
  budgetKey: { budgetKey: 1 },
  budgetTemplateCategoryKey: nextTemplateKey++,
  categoryKey: { bgColor: '#f3f3f3', categoryKey: 10, name: 'Food', parentCategory: { categoryKey: 1 } },
  month: 1,
  year: 2026,
  ...overrides,
});

const foodTemplates = [1, 2, 3].map((month) =>
  makeTemplate({ amountBudgeted: 100, month }),
);

describe('getBudgetVsActualReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.find.mockImplementation((entity: unknown) => {
      if (entity === Budget) return Promise.resolve([{ budgetKey: 1, currencyKey: { code: 'EUR' }, periodStartDay: 1 }]);
      if (entity === BudgetTemplateCategory) return Promise.resolve(foodTemplates);
      return Promise.resolve([]);
    });
    mocks.spent.clear();
  });

  it('compares monthly budgeted amounts against each row\'s spending per category', async () => {
    const transportTemplates = [1, 2, 3].map((month) =>
      makeTemplate({ amountBudgeted: 50, categoryKey: { bgColor: '#eeeeee', categoryKey: 20, name: 'Transport', parentCategory: { categoryKey: 2 } }, month }),
    );
    mocks.find.mockImplementation((entity: unknown) => {
      if (entity === Budget) return Promise.resolve([{ budgetKey: 1, currencyKey: { code: 'EUR' }, periodStartDay: 1 }]);
      if (entity === BudgetTemplateCategory) return Promise.resolve([...foodTemplates, ...transportTemplates]);
      return Promise.resolve([]);
    });
    // January's and February's food rows, and March's transport row.
    const [january, february] = foodTemplates.map((template) => template.budgetTemplateCategoryKey);
    const march = transportTemplates.at(-1)?.budgetTemplateCategoryKey;
    for (const [key, amount] of [[january, 250], [february, 50], [march, 75]] as const) if (key !== undefined) mocks.spent.set(key, amount);

    const res = makeResponse();
    await getBudgetVsActualReport(
      makeRequest({ fromDate: '2026-01-01T00:00:00.000Z', toDate: '2026-03-31T00:00:00.000Z' }),
      res,
    );

    expect(res.json).toHaveBeenCalledWith({
      completeness: { currencyCode: 'EUR', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 },
      data: [
        expect.objectContaining({ actual: 300, budgeted: 300, categoryKey: '10', name: 'Food', percentUsed: 100, variance: 0 }),
        expect.objectContaining({ actual: 75, budgeted: 150, categoryKey: '20', name: 'Transport', percentUsed: 50, variance: 75 }),
      ],
      filters: expect.any(Object),
      generatedAt: expect.any(String),
    });
  });

  it('restricts the period covered by the budget templates', async () => {
    const res = makeResponse();
    await getBudgetVsActualReport(
      makeRequest({ fromDate: '2026-02-01T00:00:00.000Z', toDate: '2026-03-31T00:00:00.000Z' }),
      res,
    );

    // Only Feb + Mar are covered → 2 months × 100 budgeted.
    const { data } = (res.json as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { data: { budgeted: number }[] };
    expect(data[0]?.budgeted).toBe(200);
  });

  it('returns an empty dataset when the user has no budgets', async () => {
    mocks.find.mockImplementation((entity: unknown) => {
      if (entity === Budget) return Promise.resolve([]);
      return Promise.resolve([]);
    });

    const res = makeResponse();
    await getBudgetVsActualReport(makeRequest(), res);

    expect(res.json).toHaveBeenCalledWith({ completeness: expect.objectContaining({ isComplete: true }), data: [], filters: expect.any(Object), generatedAt: expect.any(String) });
  });

  it('returns an empty dataset when no budget template rows overlap the period', async () => {
    mocks.find.mockImplementation((entity: unknown) => {
      if (entity === Budget) return Promise.resolve([{ budgetKey: 1, currencyKey: { code: 'EUR' }, periodStartDay: 1 }]);
      if (entity === BudgetTemplateCategory) return Promise.resolve(foodTemplates);
      return Promise.resolve([]);
    });

    const res = makeResponse();
    await getBudgetVsActualReport(makeRequest({ fromDate: '2027-01-01T00:00:00.000Z', toDate: '2027-01-31T00:00:00.000Z' }), res);

    expect(res.json).toHaveBeenCalledWith({ completeness: expect.objectContaining({ isComplete: true }), data: [], filters: expect.any(Object), generatedAt: expect.any(String) });
  });
});
