import { z } from 'zod';

import { BUDGET_PERIOD_START_DAY_MAX, BUDGET_PERIOD_START_DAY_MIN } from '@service/budget/budget-period';
import { BUDGET_VISIBILITIES } from '@service/budget/budget-visibility';
import { parseMemberFilter } from '@service/household/member-attribution';
import { Recurrency } from '@utils/budget';
import { memberKeysFilter } from '@validators/reports';
import { finiteAmount } from '@validators/shared';

// Matches the existing income-amount ceiling below (createBudgetRequestSchema.incomes[].amount) so
// every budget-domain money field shares one sanity cap. Generous enough for any real household
// budget while still rejecting fat-finger/edge-case entries (e.g. 99999999) that would otherwise
// propagate through Total Budgeted, Budget Remaining, utilization %, and Net Worth History.
export const MAX_BUDGET_CATEGORY_AMOUNT = 999999999;
const budgetCategoryAmountErrorMessage = `Amount must be ${MAX_BUDGET_CATEGORY_AMOUNT.toLocaleString('en-US')} or less`;
const budgetMonth = z.coerce.number().int().min(1).max(12);
const budgetYear = z.coerce.number().int().positive();

export const updateBudgetRequestSchema = z.object({
  body: z.object({
    countsGoals: z.boolean().optional()
      .describe('Choose this household budget to count the household\'s goals: their planned monthly contributions come off its Left to plan. The choice moves from any other budget. `false` stops it. A household\'s only household budget counts them whatever this says, and `true` on a personal budget answers 400.'),
    description: z.string().max(500).optional(),
    name: z.string().trim().min(1).max(100).optional(),
    /** The day of the month a budget month starts on: 1 (the calendar month) to 28, a day every month has. */
    periodStartDay: z.number().int().min(BUDGET_PERIOD_START_DAY_MIN).max(BUDGET_PERIOD_START_DAY_MAX).optional(),
    rolloverCarriesOverspend: z.boolean().optional(),
  }).refine(
    (body) => body.countsGoals !== undefined || body.name !== undefined || body.description !== undefined || body.periodStartDay !== undefined || body.rolloverCarriesOverspend !== undefined,
    { error: 'Nothing to update' },
  ),
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
});

/**
 * `GET /v1/budget/full`: every budget's current month. `memberKeys` measures only what those members
 * spent, or Shared (`member-attribution.ts`); the budgeted amounts stay the household's.
 */
export const getBudgetsFullRequestSchema = z.object({
  query: z.object({ memberKeys: memberKeysFilter.transform((keys) => parseMemberFilter(keys)) }),
});

export const getBudgetRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
});

export const deleteBudgetRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
});

const recurringIncomeNeedsRecurrency = (data: { isRecurrent?: boolean; recurrency?: 'ONE_TIME' | Recurrency }) =>
  data.recurrency === 'ONE_TIME' ? data.isRecurrent === false : !data.isRecurrent || data.recurrency !== undefined;
const recurringIncomeNeedsRecurrencyError = { error: 'A recurring income needs its recurrency', path: ['recurrency'] };

/**
 * One income of a budget, on a new budget or an existing one (`budget-incomes.ts`): `amount` is its
 * monthly equivalent or full one-time amount, `recurrency` the frequency it is paid at, required when it recurs.
 */
const budgetIncomeFields = z.object({
  amount: z.number().nonnegative().max(MAX_BUDGET_CATEGORY_AMOUNT, { message: budgetCategoryAmountErrorMessage })
    .describe('The full amount for ONE_TIME, otherwise the monthly equivalent: 2200 paid once a year is sent as 183.33. The budget adds these up as its monthly income.'),
  isRecurrent: z.boolean(),
  name: z.string().trim().min(1).max(100),
  recurrency: z.union([z.enum(Recurrency), z.literal('ONE_TIME')]).optional()
    .describe('For a recurring payment send its frequency and monthly equivalent. For a one-time payment send ONE_TIME, isRecurrent false and the full amount. A new budget uses its opening month.'),
});

const budgetIncomeSchema = budgetIncomeFields.refine(recurringIncomeNeedsRecurrency, recurringIncomeNeedsRecurrencyError);

export const oneTimeMonthSchema = z.number().int().min(100001).max(999912).refine((value) => value % 100 >= 1 && value % 100 <= 12)
  .describe('The selected budget month as YYYYMM. Required only for ONE_TIME.');

const validIncomeMonth = (data: { oneTimeMonth?: number; recurrency?: 'ONE_TIME' | Recurrency }) =>
  (data.recurrency === 'ONE_TIME') === (data.oneTimeMonth !== undefined);
const incomeMonthError = { error: 'Supply a budget month only for a one-time payment', path: ['oneTimeMonth'] };

/** No currency has more than 4 decimals. The service checks the budget's own precision. */
const existingBudgetIncomeFields = budgetIncomeFields.extend({
  amount: z.number().positive().max(MAX_BUDGET_CATEGORY_AMOUNT, { error: budgetCategoryAmountErrorMessage }).multipleOf(0.0001, { error: 'Amount must have at most 4 decimals' })
    .describe('The full amount for ONE_TIME, otherwise the monthly equivalent in the budget\'s currency, positive and with at most the decimals the currency has, or 2 when it has fewer: 2200 paid once a year is sent as 183.33. The budget adds these up as its monthly income.'),
  oneTimeMonth: oneTimeMonthSchema.optional(),
});

/** An income sent to an existing budget, and the budget's income it replaces, if any. */
const addedBudgetIncomeSchema = existingBudgetIncomeFields
  .extend({
    replaceIncomeKey: z.number().int().positive().optional()
      .describe('The `budgetTemplateIncomeKey` of the budget\'s income this one replaces: its amount and frequency change and it keeps its name. Without it, the income is added as a new one, whatever its name.'),
  })
  .refine(recurringIncomeNeedsRecurrency, recurringIncomeNeedsRecurrencyError)
  .refine(validIncomeMonth, incomeMonthError);

export const createBudgetRequestSchema = z.object({
  body: z.object({
    dependentsNum: z.number().nonnegative().max(50).default(0),
    houseHoldSize: z.number().nonnegative().max(100).default(1),
    incomes: z.array(budgetIncomeSchema).optional(),
    /**
     * `household` (the default) shares the budget with the whole household; `personal` makes it the
     * creator's own, which no other member sees, the household's owner and admins included. Fixed
     * once the budget exists.
     */
    visibility: z.enum(BUDGET_VISIBILITIES).default('household'),
  }),
});

export const updateBudgetAccountsRequestSchema = z.object({
  body: z.object({
    accountKeys: z.array(z.number()),
  }),
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
});

export const updateBudgetTemplateRequestSchema = z.object({
  body: z.object({
    accountKeys: z.array(z.number()),
  }),
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    budgetTemplateCategoryKey: z.coerce.number().positive(),
  }),
});

/** A forecast covers the current month and the ones after it: 3 to 12 months in all. */
export const getBudgetForecastRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
  query: z.object({
    months: z.coerce.number().int().min(3).max(12).default(6),
  }),
});

/** Suggestions use complete months only: the last 3, 6 or 12 before the requested month. */
export const getBudgetSuggestionsRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
  query: z.object({
    month: budgetMonth,
    months: z.coerce.number().pipe(z.union([z.literal(3), z.literal(6), z.literal(12)])).default(3),
    year: budgetYear,
  }),
});

export const getBudgetTemplateByYearAndMonthRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    month: budgetMonth,
    year: budgetYear,
  }),
});

const moveSnapshot = z.object({
  adjustment: z.number().default(0)
    .describe('The category\'s adjustment for the month, as `category_adjustment` gives it. Leave out for none.'),
  categoryKey: z.number().int().positive(),
  planned: z.number().nonnegative(),
  rolledOver: z.number(),
  spent: z.number(),
});

export const moveBudgetAmountRequestSchema = z.object({
  body: z.object({
    amount: z.number().positive().max(MAX_BUDGET_CATEGORY_AMOUNT),
    currencyCode: z.string().length(3),
    periodStartDay: z.number().int().min(BUDGET_PERIOD_START_DAY_MIN).max(BUDGET_PERIOD_START_DAY_MAX),
    source: moveSnapshot,
    target: moveSnapshot,
  }),
  params: z.object({ budgetKey: z.coerce.number().int().positive(), month: budgetMonth, year: budgetYear }),
});

export const getBudgetTemplateByYearRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    year: budgetYear,
  }),
});

export const getBudgetTemplateByYearUntilMonthRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    month: budgetMonth,
    year: budgetYear,
  }),
});

export const updateBudgetCategoryAmountRequestSchema = z.object({
  body: z.object({
    adjustment: z.number().min(-MAX_BUDGET_CATEGORY_AMOUNT).max(MAX_BUDGET_CATEGORY_AMOUNT, { error: budgetCategoryAmountErrorMessage })
      .multipleOf(0.0001, { error: 'Adjustment must have at most 4 decimals' })
      .nullable()
      .optional()
      .describe('An amount added to what this month may spend, on top of the plan and what rollover carries in, in the budget\'s currency: a starting balance, or a correction. Negative takes out, and cannot take out more than the category has left. `null` or 0 removes it. Needs rollover on. It is set for this month only, whatever `applyToFollowingMonths` says, and what is left of it carries on through rollover.'),
    amount: finiteAmount
      .pipe(z.number().positive().max(MAX_BUDGET_CATEGORY_AMOUNT, { message: budgetCategoryAmountErrorMessage }))
      .optional()
      .describe(`A decimal amount greater than zero and at most ${MAX_BUDGET_CATEGORY_AMOUNT}.`),
    applyToFollowingMonths: z.boolean().optional().default(true),
    recurrency: z.enum(Recurrency).optional(),
    removeAdjustments: z.boolean().optional().default(false)
      .describe('Send true to turn rollover off for months that have an adjustment, which removes them. Without it, that change answers 409 with the code `budget_adjustment_removal_unconfirmed` and changes nothing.'),
    rolloverEnabled: z.boolean().optional(),
  }),
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    categoryKey: z.coerce.number().positive(),
    month: budgetMonth,
    year: budgetYear,
  }),
});

export const deleteBudgetCategoryRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    categoryKey: z.coerce.number().positive(),
    month: budgetMonth,
    year: budgetYear,
  }),
});

export const addBudgetCategoryRequestSchema = z.object({
  body: z.object({
    amountBudgeted: z.number().positive().max(MAX_BUDGET_CATEGORY_AMOUNT, { message: budgetCategoryAmountErrorMessage }),
    categoryKey: z.number().positive(),
    recurrency: z.enum(Recurrency).optional(),
  }),
  params: z.object({
    budgetKey: z.coerce.number().positive(),
  }),
});

export const removeCategoryFromBudgetRequestSchema = z.object({
  params: z.object({
    budgetKey: z.coerce.number().positive(),
    categoryKey: z.coerce.number().positive(),
  }),
  query: z.object({
    // `true`/`false` (or `1`/`0`), off when absent. Not `z.coerce.boolean()`: it reads the string
    // `false` as on, which turned every "remove from this month on" into "remove every month".
    deletePreviousMonths: z
      .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
      .default(false)
      .transform((value) => value === true || value === 'true' || value === '1'),
  }),
});

/**
 * `POST /v1/budget/:budgetKey/incomes`: incomes to add to an existing budget, each added or
 * replacing the budget's income it names. Two cannot replace the same income.
 */
export const addBudgetIncomesRequestSchema = z.object({
  body: z.object({
    incomes: z
      .array(addedBudgetIncomeSchema)
      .min(1)
      .max(20)
      .refine((incomes) => {
        const replaced = incomes.flatMap((income) => (income.replaceIncomeKey === undefined ? [] : [income.replaceIncomeKey]));
        return new Set(replaced).size === replaced.length;
      }, { error: 'Two incomes cannot replace the same income' }),
  }),
  params: z.object({
    budgetKey: z.coerce.number().int().positive(),
  }),
});

const budgetIncomeParams = z.object({
  budgetKey: z.coerce.number().int().positive(),
  incomeKey: z.coerce.number().int().positive(),
});

/**
 * `PATCH /v1/budget/:budgetKey/incomes/:incomeKey`: the fields to change. Older clients
 * send every field.
 */
export const updateBudgetIncomeRequestSchema = z.object({
  body: existingBudgetIncomeFields.partial()
    .refine(recurringIncomeNeedsRecurrency, recurringIncomeNeedsRecurrencyError)
    .refine(validIncomeMonth, incomeMonthError)
    .refine((income) => Object.keys(income).length > 0, { error: 'Nothing to update' }),
  params: budgetIncomeParams,
});

export const deleteBudgetIncomeRequestSchema = z.object({
  params: budgetIncomeParams,
});
