import { createInstance } from 'i18next'

import { foundationResources } from '@/lib/i18n'

import type { BudgetDto, BudgetRecurrence, BudgetYearDto } from './budgets-contract'

/** English copy for mapping a fixture outside a render. The resources are inline, so it is ready at once. */
export const fixtureT = (() => {
  const instance = createInstance()
  void instance.init({ lng: 'en', fallbackLng: 'en', resources: foundationResources, initAsync: false, interpolation: { escapeValue: false } })
  return instance.t
})()

export const parentRow = {
  category_amount: 120,
  category_bg_color: '#fff',
  category_budgeted_amount: 100,
  category_icon: null,
  category_is_system_category: true,
  category_key: 10,
  category_recurrency: null,
  category_text_color: '#000',
  child_category_name: null,
  parent_category_name: 'Home',
  category_adjustment: 0,
  category_available: 100,
  category_rolled_over: 0,
  category_rollover_enabled: false,
  category_rollover_incomplete: false,
} as const

export const childRow = {
  ...parentRow,
  category_amount: 120,
  category_budgeted_amount: 100,
  category_key: 11,
  category_recurrency: 'MONTHLY' as const,
  child_category_name: 'Rent',
}

/** A subcategory with rollover on that carries `rolledOver` in from last month. */
export const rolloverChildRow = (rolledOver: number, extra: Partial<Omit<typeof childRow, 'category_recurrency'>> & { category_recurrency?: BudgetRecurrence | null } = {}) => ({
  ...childRow,
  ...extra,
  category_available: (extra.category_budgeted_amount ?? childRow.category_budgeted_amount) + rolledOver,
  category_rolled_over: rolledOver,
  category_rollover_enabled: true,
})

export const budgetFixture: BudgetDto = {
  accounts: [{ accountKey: 4, accountName: 'Daily account' }],
  budgetKey: 7,
  categories: [parentRow, childRow],
  currencyCode: 'EUR',
  description: null,
  incomes: [{ amount: 2000, budgetTemplateIncomeKey: 2, name: 'Salary', recurrency: 'MONTHLY' }],
  month: 7,
  name: 'Household plan',
  period: { firstDay: '2026-07-01', lastDay: '2026-07-31' },
  periodStartDay: 1,
  rolloverCarriesOverspend: true,
  visibility: 'household',
  year: 2026,
}

export const budgetYearFixture: BudgetYearDto = {
  accounts: [{ accountKey: 4, accountName: 'Daily account' }],
  budgetKey: 7,
  categories: [
    { ...parentRow, category_amount: 1_200, category_budgeted_amount: 1_200, category_available: 1_200 },
    { ...childRow, category_amount: 1_200, category_budgeted_amount: 1_200, category_available: 1_200 },
  ],
  currencyCode: 'EUR',
  description: null,
  incomes: [{ amount: 2000, budgetTemplateIncomeKey: 2, name: 'Salary', recurrency: 'MONTHLY' }],
  name: 'Household plan',
  visibility: 'household',
  year: 2026,
}
