import { LockMode, PopulateHint, QueryOrder, UniqueConstraintViolationException } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { currencyDecimals, zeroIfUnshown } from '@wondermoney/shared';
import { addMonths, subMonths } from 'date-fns';
import type { NextFunction, Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';

import { DI } from '@app/app';
import { TENANT_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { BudgetTemplateIncome } from '@entity/BudgetTemplateIncome';
import { Category } from '@entity/Category';
import type { Currency } from '@entity/Currency';
import { authedContext } from '@middleware/authed-context';
import { visibleAccountWhere } from '@service/account/account-access';
import { recordBudgetCreated, requestPlatform } from '@service/analytics/service-events.service';
import { applyAdjustment, assertAdjustmentCovered, ownFigures } from '@service/budget/budget-adjustment';
import { getBudgetForecast as forecastBudget } from '@service/budget/budget-forecast.service';
import { chooseGoalCounting, goalCountingOf, keepGoalCounting, loadGoalContributions, loadGoalCounting } from '@service/budget/budget-goals.service';
import { addIncomesToBudget, deleteBudgetIncome, newBudgetIncome, updateBudgetIncome } from '@service/budget/budget-incomes';
import { budgetMonthOf, budgetPeriodDays, budgetPeriodRange, shiftBudgetMonth } from '@service/budget/budget-period';
import { getMonthRollover, rolloverRowsOf, withRollover } from '@service/budget/budget-rollover.service';
import { suggestBudgetAmounts } from '@service/budget/budget-suggestions.service';
import { budgetVisibilityOf } from '@service/budget/budget-visibility';
import { ensureBudgetYear } from '@service/budget/budget-year.service';
import { type BudgetSpendingCategory, getBudgetSpending } from '@service/budget/spending';
import { accountNameOrNull } from '@utils/account-name';
import { calculateAmountBudgeted, Recurrency } from '@utils/budget';
import { BadRequestError, ConflictError, NotFoundError } from '@utils/errors';
import { addMoney, big, subtractMoney } from '@utils/money';
import {
  addBudgetCategoryRequestSchema,
  addBudgetIncomesRequestSchema,
  createBudgetRequestSchema,
  deleteBudgetCategoryRequestSchema,
  deleteBudgetIncomeRequestSchema,
  deleteBudgetRequestSchema,
  getBudgetForecastRequestSchema,
  getBudgetRequestSchema,
  getBudgetsFullRequestSchema,
  getBudgetSuggestionsRequestSchema,
  getBudgetTemplateByYearAndMonthRequestSchema,
  getBudgetTemplateByYearRequestSchema,
  getBudgetTemplateByYearUntilMonthRequestSchema,
  MAX_BUDGET_CATEGORY_AMOUNT,
  moveBudgetAmountRequestSchema,
  removeCategoryFromBudgetRequestSchema,
  updateBudgetAccountsRequestSchema,
  updateBudgetCategoryAmountRequestSchema,
  updateBudgetIncomeRequestSchema,
  updateBudgetRequestSchema,
  updateBudgetTemplateRequestSchema,
} from '@validators/budget';
import { zParse } from '@validators/parser';

/**
 * Adds a category to a budget from the budget month today is in (its start day decides which). In
 * a year the category has no row in, every month gets one; in a year it has rows in (it was removed
 * from a month on), only its missing months from this month on: the months before keep what they
 * had, and stay empty where it was removed. That is this month's year and any later year the
 * budget already has (next year exists from 1 December). A category the budget still plans in
 * this month or a later one is refused.
 */
export async function addBudgetCategory(req: Request, res: Response, next: NextFunction) {
  const { tenant } = authedContext(req);
  const {
    body: { amountBudgeted, categoryKey, recurrency },
    params: { budgetKey },
  } = await zParse(addBudgetCategoryRequestSchema, req);
  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  // Only a subcategory is budgeted: a parent category's figures are the sum of its subcategories'.
  const category = await DI.em.findOne(Category, {
    categoryKey,
    deletedAt: undefined,
    parentCategory: { $ne: null },
  });
  if (!category) {
    next(new NotFoundError('Category not found')); return;
  }

  // A year the yearly extension has not reached yet starts from December first: December may
  // already plan the category for it, and a row added here must not stand for the whole year and
  // keep the budget's other categories out of it.
  const current = budgetMonthOf(budget, new Date());
  await ensureBudgetYear(DI.em, { budgetKey: budget.budgetKey, tenantKey: tenant.tenantKey, year: current.year });

  const rows = await DI.em.find(
    BudgetTemplateCategory,
    { budgetKey: budget, year: { $gte: current.year } },
    { fields: ['year', 'month', 'categoryKey'] },
  );
  const isFromCurrent = (year: number, month: number) => year > current.year || (year === current.year && month >= current.month);
  const categoryRows = rows.filter((row) => row.categoryKey.categoryKey === category.categoryKey);
  if (categoryRows.some((row) => isFromCurrent(row.year, row.month))) {
    next(new BadRequestError(CATEGORY_ALREADY_PLANNED)); return;
  }
  const yearsWithCategory = new Set(categoryRows.map((row) => row.year));
  const years = [...new Set([current.year, ...rows.map((row) => row.year)])].sort((a, b) => a - b);
  const monthAccounts = await budgetMonthAccounts(budget);
  const budgetTemplateCategories = [];
  for (const year of years) {
    for (let month = 1; month <= 12; month++) {
      // The category has no row from this month on (checked above), so only earlier months can hold one.
      if (yearsWithCategory.has(year) && !isFromCurrent(year, month)) continue;
      const budgetTemplateCategory = new BudgetTemplateCategory();
      budgetTemplateCategory.budgetKey = budget;
      budgetTemplateCategory.categoryKey = category;
      budgetTemplateCategory.amountBudgeted = amountBudgeted;
      budgetTemplateCategory.recurrency = recurrency || category.recurrency;
      budgetTemplateCategory.year = year;
      budgetTemplateCategory.month = month;
      budgetTemplateCategory.accounts.add(monthAccounts(year, month));
      budgetTemplateCategories.push(budgetTemplateCategory);
    }
  }

  try {
    await DI.em.persist(budgetTemplateCategories).flush();
  } catch (error) {
    // Another request added the category between the check and this insert.
    if (error instanceof UniqueConstraintViolationException) {
      next(new BadRequestError(CATEGORY_ALREADY_PLANNED)); return;
    }
    throw error;
  }
  return res.sendStatus(StatusCodes.CREATED);
}

const CATEGORY_ALREADY_PLANNED = 'Category is already in the budget from this month on';

/**
 * Adds incomes to an existing budget; an income that names one of its incomes replaces that one
 * (`budget-incomes.ts`). Answers the budget's incomes, each `amount` its monthly equivalent.
 */
export async function addBudgetIncomes(req: Request, res: Response) {
  const { tenant } = authedContext(req);
  const {
    body: { incomes },
    params: { budgetKey },
  } = await zParse(addBudgetIncomesRequestSchema, req);
  const stored = await addIncomesToBudget(DI.em, { budgetKey, incomes, tenant });
  return sendBudgetIncomes(res, stored);
}

export async function createBudget(req: Request, res: Response, next: NextFunction) {
  const { user } = authedContext(req);
  const {
    body: { dependentsNum, houseHoldSize, incomes, visibility },
  } = await zParse(createBudgetRequestSchema, req);

  // A budget belongs to the user's household: shared with it, or (personal) its creator's alone.
  const appuserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(user);
  if (!appuserTenant) {
    next(new NotFoundError('Tenant not found')); return;
  }

  // An income is kept with its currency's decimals; the request's user holds only the currency's key.
  await DI.em.populate(user, ['currencyKey']);

  // Create Budget
  const budget = new Budget();
  budget.appuserKey = user;
  budget.tenantKey = appuserTenant.tenantKey;
  budget.ownerAppuserKey = visibility === 'personal' ? user : null;
  budget.currencyKey = user.currencyKey;
  budget.numAdults = houseHoldSize - dependentsNum;
  budget.numDependents = dependentsNum;

  // Create budget template INCOMES, each its monthly equivalent beside its frequency.
  const incomeTemplates = (incomes ?? []).map((income) => newBudgetIncome(budget, income));

  // Create budget template categories
  // Get default categories
  let defaultBudgetCategories = await DI.em.getRepository(Category).getBudgetDefaultCategories();

  // Filter out DEPENDENTS category and its child categories if user has no dependents
  if (dependentsNum === 0) {
    defaultBudgetCategories = defaultBudgetCategories.filter((category) => {
      // Exclude categories that are dependent-related:
      // 1. Parent category named 'DEPENDENTS'
      // 2. Child categories that have 'DEPENDENTS' as parent category
      const isDependentsCategory = category.name === 'DEPENDENTS';
      const isChildOfDependents = category.parentCategory?.name === 'DEPENDENTS';

      return !isDependentsCategory && !isChildOfDependents;
    });
  }

  // For each category, calculate the amount budgeted using the user data
  // The income amount is already anualized
  const totalHouseholdAnualizedMonthlyIncome =
    incomes && incomes.length > 0 ? incomes.reduce((acc, income) => acc + income.amount, 0) : 0;

  // Creates budget template categories for all default categories and for the whole year
  const budgetTemplateCategories = defaultBudgetCategories.flatMap((category) => {
    const categoriesTemplates = [];
    for (const month of Array(12).keys()) {
      const budgetTemplateCategory = new BudgetTemplateCategory();
      budgetTemplateCategory.budgetKey = budget;
      budgetTemplateCategory.categoryKey = category;
      budgetTemplateCategory.amountBudgeted = calculateAmountBudgeted({
        category,
        numAdults: budget.numAdults,
        numDependents: budget.numDependents,
        totalHouseholdAnualizedMonthlyIncome,
      });
      budgetTemplateCategory.year = new Date().getFullYear();
      budgetTemplateCategory.month = month + 1;
      budgetTemplateCategory.recurrency = category.recurrency;
      categoriesTemplates.push(budgetTemplateCategory);
    }
    return categoriesTemplates;
  });
  budget.budgetTemplatesCategory.add(budgetTemplateCategories);
  // Serialize creates by this member, so even concurrent saves have just one first budget.
  // A deleted budget still counts. A shared budget somebody else created does not.
  const firstBudget = await DI.em.transactional(async (tx) => {
    await tx.lock(user, LockMode.PESSIMISTIC_WRITE);
    // After the member's row, which the same member's running restore holds until it ends.
    if (budgetVisibilityOf(budget) === 'household') await keepGoalCounting(tx, budget.tenantKey.tenantKey);
    const previous = await tx.findOne(Budget, { appuserKey: user, tenantKey: budget.tenantKey }, { fields: ['budgetKey'] });
    await tx.persist([budget, ...incomeTemplates, ...budgetTemplateCategories]).flush();
    return !previous;
  });
  await recordBudgetCreated(DI.em, user, { platform: requestPlatform(req) });

  return res.status(StatusCodes.CREATED).json({ budgetKey: budget.budgetKey, firstBudget });
}

export async function deleteBudget(req: Request, res: Response) {
  const {
    params: { budgetKey },
  } = await zParse(deleteBudgetRequestSchema, req);
  // A budget of another household is filtered out, so it reads as missing: 404, not a 500.
  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) throw new NotFoundError('Budget not found');
  budget.deletedAt = new Date();
  await DI.em.persist(budget).flush();
  return res.sendStatus(StatusCodes.OK);
}

export async function deleteBudgetCategory(req: Request, res: Response, next: NextFunction) {
  const {
    params: { budgetKey, categoryKey, month, year },
  } = await zParse(deleteBudgetCategoryRequestSchema, req);
  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  const budgetTemplateCategory = await DI.em.findOne(BudgetTemplateCategory, {
    budgetKey: { budgetKey },
    categoryKey: {
      categoryKey,
    },
    month,
    year,
  });
  if (!budgetTemplateCategory) {
    next(new NotFoundError('Budget template category not found')); return;
  }
  await DI.em.remove(budgetTemplateCategory).flush();
  return res.sendStatus(StatusCodes.OK);
}

export async function editBudget(req: Request, res: Response) {
  const {
    body: { countsGoals, description, name, periodStartDay, rolloverCarriesOverspend },
    params: { budgetKey },
  } = await zParse(updateBudgetRequestSchema, req);
  // A budget of another household is filtered out, so it reads as missing: 404, not a 500.
  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) throw new NotFoundError('Budget not found');
  await DI.em.transactional(async (em) => {
    if (countsGoals !== undefined) await chooseGoalCounting(em, budget, countsGoals);
    if (name !== undefined) budget.name = name;
    if (description !== undefined) budget.description = description;
    if (periodStartDay !== undefined) budget.periodStartDay = periodStartDay;
    if (rolloverCarriesOverspend !== undefined) budget.rolloverCarriesOverspend = rolloverCarriesOverspend;
  });
  return res.sendStatus(StatusCodes.OK);
}

export async function getBudget(req: Request, res: Response, next: NextFunction) {
  const { tenant } = authedContext(req);
  const {
    params: { budgetKey },
  } = await zParse(getBudgetRequestSchema, req);
  const budget = await DI.em.findOne(
    Budget,
    {
        budgetKey,
      deletedAt: undefined,
    },
    {
      populate: ['budgetTemplatesCategory'],
    },
  );
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  const transformedData = {
    ...goalCountingOf(budget, await loadGoalCounting(DI.em, tenant.tenantKey)),
    budgetKey: budget.budgetKey,
    description: budget.description,
    name: budget.name,
    periodStartDay: budget.periodStartDay,
    rolloverCarriesOverspend: budget.rolloverCarriesOverspend,
    visibility: budgetVisibilityOf(budget),
  };
  return res.json({ budget: transformedData });
}

export async function getBudgetAccounts(req: Request, res: Response, next: NextFunction) {
  const {
    params: { budgetKey },
  } = await zParse(getBudgetRequestSchema, req);
  const budget = await DI.em.findOne(
    Budget,
    {
        budgetKey,
      deletedAt: undefined,
    },
    {
      populate: ['budgetTemplatesCategory', 'budgetTemplatesCategory.accounts'],
      populateOrderBy: {
        // Latest month first: order by year, then month.
        // eslint-disable-next-line perfectionist/sort-objects -- the key order is the sort order
        budgetTemplatesCategory: { year: QueryOrder.DESC, month: QueryOrder.DESC },
      },
      populateWhere: PopulateHint.INFER,
    },
  );
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }

  const budgetTemplates = budget.budgetTemplatesCategory.getItems();
  if (!budgetTemplates.length) {
    next(new NotFoundError('Budget template not found')); return;
  }

  const lastMonthBudgetTemplate = budgetTemplates.at(0);
  if (lastMonthBudgetTemplate === undefined) {
    next(new NotFoundError('Budget template not found')); return;
  }

  // The linked accounts by key and name; read an account itself from `/v1/account`.
  const accounts = lastMonthBudgetTemplate.accounts.getItems().map((account) => ({ accountKey: account.accountKey, accountName: accountNameOrNull(account.accountName) }));

  return res.json({ accounts });
}

/** Changes one of a budget's incomes. Answers as `addBudgetIncomes` does. */
export async function editBudgetIncome(req: Request, res: Response) {
  const { tenant } = authedContext(req);
  const {
    body: income,
    params: { budgetKey, incomeKey },
  } = await zParse(updateBudgetIncomeRequestSchema, req);
  return sendBudgetIncomes(res, await updateBudgetIncome(DI.em, { budgetKey, income, incomeKey, tenant }));
}

/** Removes one of a budget's incomes. Answers as `addBudgetIncomes` does. */
export async function removeBudgetIncome(req: Request, res: Response) {
  const { tenant } = authedContext(req);
  const {
    params: { budgetKey, incomeKey },
  } = await zParse(deleteBudgetIncomeRequestSchema, req);
  return sendBudgetIncomes(res, await deleteBudgetIncome(DI.em, { budgetKey, incomeKey, tenant }));
}

function sendBudgetIncomes(res: Response, incomes: BudgetTemplateIncome[] | null) {
  if (!incomes) throw new NotFoundError('Budget not found');
  return res.json({
    incomes: incomes.map((income) => ({
      amount: income.amount,
      budgetTemplateIncomeKey: income.budgetTemplateIncomeKey,
      name: income.name,
      recurrency: income.recurrency,
    })),
  });
}

/**
 * The budget's forecast for the current month and the months after it (`months`, 3 to 12): what
 * each month plans, has spent so far (the current month only), is expected to spend from its
 * recurring items, and leaves of its planned income (`budget-forecast.service.ts`).
 */
export async function getBudgetForecast(req: Request, res: Response, next: NextFunction) {
  const { tenant, user } = authedContext(req);
  const {
    params: { budgetKey },
    query: { months },
  } = await zParse(getBudgetForecastRequestSchema, req);
  const now = new Date();
  // The window starts at the budget month today is in, which the budget's start day decides.
  const settings = await DI.em.findOne(Budget, { budgetKey, deletedAt: null });
  if (!settings) {
    next(new NotFoundError('Budget not found')); return;
  }
  // A window that reaches into next year needs next year's rows, copied from December.
  const lastMonth = shiftBudgetMonth(budgetMonthOf(settings, now), months - 1);
  if (lastMonth.year > now.getUTCFullYear()) await extendBudgetIntoYear(budgetKey, tenant.tenantKey, lastMonth.year);

  const budget = await DI.em.findOne(
    Budget,
    { budgetKey, deletedAt: null },
    { populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts', 'budgetTemplatesCategory.categoryKey.parentCategory'] },
  );
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  const incomes = await DI.em.find(BudgetTemplateIncome, { budgetKey: { budgetKey } });

  const forecast = await forecastBudget(DI.em, { budget, incomes, months, now, tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey });
  return res.json(forecast);
}

/**
 * Suggested monthly limits from the household's own spending, per budget category. The window is
 * the last `months` complete months before the requested month, which for a month ahead end where
 * the running month starts; a category with too little history is returned flagged rather than
 * suggested.
 */
export async function getBudgets(_req: Request, res: Response) {
  const budgets = await DI.em.find(
    Budget,
    {
      deletedAt: undefined,
    },
    {
      populate: ['budgetTemplatesCategory'],
    },
  );
  const transformedData = budgets.map((b) => ({
    budgetKey: b.budgetKey,
    budgetTemplates: b.budgetTemplatesCategory.getItems().map((btc) => ({
      budgetTemplateCategoryKey: btc.budgetTemplateCategoryKey,
    })),
    description: b.description,
    name: b.name,
    periodStartDay: b.periodStartDay,
    visibility: budgetVisibilityOf(b),
  }));
  return res.json({ budgets: transformedData });
}

export async function getBudgetsFull(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    query: { memberKeys },
  } = await zParse(getBudgetsFullRequestSchema, req);
  // Each budget is shown in the budget month today is in, which its start day decides.
  const now = new Date();

  // Fetch all budgets for the user
  const findBudgets = (refresh: boolean) =>
    DI.em.find(
      Budget,
      {
        deletedAt: undefined,
      },
      {
        populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts'],
        populateWhere: PopulateHint.INFER,
        refresh,
      },
    );
  let budgets = await findBudgets(false);

  // A budget with no rows for its current month's year yet (the yearly extension has not reached
  // it) starts the year from last December. Not the example's, where reading changes nothing: its
  // budget is left out below until the demo's daily refresh has started the year.
  let extended = 0;
  for (const budget of req.isExampleRequest ? [] : budgets) {
    const { year } = budgetMonthOf(budget, now);
    if (!budget.budgetTemplatesCategory.getItems().some((bt) => bt.year === year)) {
      extended += await ensureBudgetYear(DI.em, { budgetKey: budget.budgetKey, tenantKey: tenant.tenantKey, year });
    }
  }
  if (extended > 0) budgets = await findBudgets(true);

  if (!budgets.length) {
    return res.json({ budgets: [] });
  }

  // Fetch incomes for all budgets in a single query to avoid N+1 lookups inside the loop below.
  // Oldest first: of two incomes with one name, the first is the one adding an income replaces.
  const allBudgetIncomes = await DI.em.find(
    BudgetTemplateIncome,
    { budgetKey: { budgetKey: { $in: budgets.map((b) => b.budgetKey) } } },
    { orderBy: { budgetTemplateIncomeKey: 'asc' } },
  );
  const budgetIncomesByBudgetKey = new Map<number, BudgetTemplateIncome[]>();
  for (const income of allBudgetIncomes) {
    const key = income.budgetKey.budgetKey;
    const existing = budgetIncomesByBudgetKey.get(key);
    if (existing) {
      existing.push(income);
    } else {
      budgetIncomesByBudgetKey.set(key, [income]);
    }
  }

  const goalCounting = await loadGoalCounting(DI.em, tenant.tenantKey);
  const budgetsData = [];

  for (const budget of budgets) {
    const budgetIncomes = budgetIncomesByBudgetKey.get(budget.budgetKey) ?? [];

    const budgetTemplates = budget.budgetTemplatesCategory.getItems();
    const { month, year } = budgetMonthOf(budget, now);

    // Filter for current month and year
    const currentMonthBudgetTemplates = budgetTemplates.filter((bt) => bt.year === year && bt.month === month);

    // Skip this budget if no templates found for current month
    if (currentMonthBudgetTemplates.length === 0) {
      continue;
    }

    const accounts = currentMonthBudgetTemplates.flatMap((template) => template.accounts.getItems());

    const { categories, completeness } = await getBudgetSpending({
      accountKeys: accounts.map((account) => account.accountKey),
      currency: budget.currencyKey,
      members: memberKeys,
      period: 'monthly',
      periodStartDay: budget.periodStartDay,
      templateKeys: currentMonthBudgetTemplates.map((template) => template.budgetTemplateCategoryKey),
      tenantKey: tenant.tenantKey,
      viewerAppuserKey: user.appuserKey,
    });
    const { categories: budgetAmount, rolloverComplete } = await monthWithRollover(budget, categories, { month, tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey, year });

    budgetsData.push({
      ...goalCountingOf(budget, goalCounting),
      accounts: currentMonthBudgetTemplates[0]!.accounts.getItems().map((account) => ({
        accountKey: account.accountKey,
        accountName: accountNameOrNull(account.accountName),
      })),
      budgetKey: budget.budgetKey,
      categories: budgetAmount,
      completeness,
      currencyCode: budget.currencyKey.code,
      description: budget.description,
      incomes: budgetIncomes,
      month: currentMonthBudgetTemplates[0]!.month,
      name: budget.name,
      period: budgetPeriodDays(budgetPeriodRange(budget, year, month)),
      periodStartDay: budget.periodStartDay,
      rolloverCarriesOverspend: budget.rolloverCarriesOverspend,
      rolloverComplete,
      visibility: budgetVisibilityOf(budget),
      year: currentMonthBudgetTemplates[0]!.year,
    });
  }

  return res.json({ budgets: budgetsData });
}

export async function getBudgetSuggestions(req: Request, res: Response, next: NextFunction) {
  const { tenant, user } = authedContext(req);
  const {
    params: { budgetKey },
    query: { month, months, year },
  } = await zParse(getBudgetSuggestionsRequestSchema, req);
  const budget = await DI.em.findOne(Budget, { budgetKey, deletedAt: null });
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  // A month of next year may not have its rows yet, and the suggestions are for its categories.
  await extendBudgetIntoYear(budgetKey, tenant.tenantKey, year);
  // The budget's own accounts when it has any; the service falls back to every visible account.
  const templates = await DI.em.find(
    BudgetTemplateCategory,
    { budgetKey: { budgetKey }, month, year },
    { populate: ['accounts'] },
  );
  const accountKeys = [...new Set(templates.flatMap((template) => template.accounts.getItems().map((account) => account.accountKey)))];

  const suggestions = await suggestBudgetAmounts({
    accountKeys,
    budgetKey,
    months,
    targetMonth: { month, year },
    tenantKey: tenant.tenantKey,
    viewerAppuserKey: user.appuserKey,
  });
  return res.json(suggestions);
}

export async function getBudgetTemplateByYear(req: Request, res: Response, next: NextFunction) {
  const { tenant, user } = authedContext(req);
  const {
    params: { budgetKey, year },
  } = await zParse(getBudgetTemplateByYearRequestSchema, req);
  await extendBudgetIntoYear(budgetKey, tenant.tenantKey, year);
  const budget = await DI.em.findOne(
    Budget,
    {
        budgetKey,
      budgetTemplatesCategory: {
        year,
      },
      deletedAt: undefined,
    },
    {
      populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts'],
      populateWhere: PopulateHint.INFER,
    },
  );
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }

  const budgetIncomes = await DI.em.find(BudgetTemplateIncome, { budgetKey: { budgetKey } }, { orderBy: { budgetTemplateIncomeKey: 'asc' } });

  const budgetTemplates = budget.budgetTemplatesCategory.getItems();
  if (!budgetTemplates.length) {
    next(new NotFoundError('Budget templates not found')); return;
  }
  const accounts = budgetTemplates.flatMap((template) => template.accounts.getItems());

  const { budgetAmount, completeness } = await getCategoriesDataForBudget(accounts, budgetTemplates, tenant.tenantKey, user.appuserKey, budget);
  return res.json({
    budget: {
      accounts: budget.budgetTemplatesCategory[0]!.accounts.getItems().map((account) => ({
        accountKey: account.accountKey,
        accountName: accountNameOrNull(account.accountName),
      })),
      budgetKey: budget.budgetKey,
      categories: budgetAmount,
      currencyCode: budget.currencyKey.code,
      description: budget.description,
      incomes: budgetIncomes,
      name: budget.name,
      visibility: budgetVisibilityOf(budget),
      year: budget.budgetTemplatesCategory[0]!.year,
    },
    completeness,
  });
}

export async function getBudgetTemplateByYearAndMonth(req: Request, res: Response, next: NextFunction) {
  const { tenant, user } = authedContext(req);
  const {
    params: { budgetKey, month, year },
  } = await zParse(getBudgetTemplateByYearAndMonthRequestSchema, req);
  await extendBudgetIntoYear(budgetKey, tenant.tenantKey, year);
  // From December, the next month is in the next year: make sure it exists so it can be offered.
  if (month === 12) await extendBudgetIntoYear(budgetKey, tenant.tenantKey, year + 1);
  const budget = await DI.em.findOne(
    Budget,
    {
        budgetKey,
      deletedAt: undefined,
    },
    {
      populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts'],
      populateWhere: PopulateHint.INFER,
    },
  );
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }

  const budgetIncomes = await DI.em.find(BudgetTemplateIncome, { budgetKey: { budgetKey } }, { orderBy: { budgetTemplateIncomeKey: 'asc' } });

  const budgetTemplates = budget.budgetTemplatesCategory.getItems();
  if (!budgetTemplates.length) {
    next(new NotFoundError('Budget template not found')); return;
  }
  const currentMonthBudgetTemplates = budgetTemplates.filter((bt) => bt.year === year && bt.month === month);
  if (currentMonthBudgetTemplates.length === 0) {
    next(new NotFoundError('Budget templates not found')); return;
  }
  const { budgetAmount, completeness, rolloverComplete } = await readBudgetMonth(budget, currentMonthBudgetTemplates, {
    month, tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey, year,
  });

  const [goalContributions = null] = await loadGoalContributions(DI.em, { budget, months: [{ month, year }], now: new Date(), tenantKey: tenant.tenantKey });

  // Create a date object for the 15th of the month to avoid timezone edge cases
  const currentDate = new Date(year, month - 1, 15); // month - 1 because Date constructor expects 0-based month
  const nextMonth = addMonths(currentDate, 1);
  const previousMonth = subMonths(currentDate, 1);

  // The budget holds every year's rows: describe the requested month from its own rows.
  const monthTemplate = currentMonthBudgetTemplates[0]!;
  return res.json({
    budget: {
      accounts: monthTemplate.accounts.getItems().map((account) => ({
        accountKey: account.accountKey,
        accountName: accountNameOrNull(account.accountName),
      })),
      budgetKey: budget.budgetKey,
      categories: budgetAmount,
      currencyCode: budget.currencyKey.code,
      description: budget.description,
      // What Left to plan takes off for goals; null for a past month and a budget that doesn't count them.
      goalContributions,
      incomes: budgetIncomes,
      month: monthTemplate.month,
      name: budget.name,
      // The days the month covers, which its start day decides: clients show them under its name.
      period: budgetPeriodDays(budgetPeriodRange(budget, year, month)),
      periodStartDay: budget.periodStartDay,
      rolloverCarriesOverspend: budget.rolloverCarriesOverspend,
      visibility: budgetVisibilityOf(budget),
      year: monthTemplate.year,
    },
    completeness,
    hasNextMonth: budgetTemplates.some(
      (budgetTemplate) =>
        budgetTemplate.month === nextMonth.getMonth() + 1 && budgetTemplate.year === nextMonth.getFullYear(),
    ),
    hasPreviousMonth: budgetTemplates.some(
      (budgetTemplate) =>
        budgetTemplate.month === previousMonth.getMonth() + 1 && budgetTemplate.year === previousMonth.getFullYear(),
    ),
    rolloverComplete,
  });
}

export async function getBudgetTemplateByYearUntilMonth(req: Request, res: Response, next: NextFunction) {
  const { tenant, user } = authedContext(req);
  const {
    params: { budgetKey, month, year },
  } = await zParse(getBudgetTemplateByYearUntilMonthRequestSchema, req);
  await extendBudgetIntoYear(budgetKey, tenant.tenantKey, year);

  const budget = await DI.em.findOne(
    Budget,
    {
        budgetKey,
      budgetTemplatesCategory: {
        month: {
          $lte: month,
        },
        year,
      },
      deletedAt: undefined,
    },
    {
      populate: ['currencyKey', 'budgetTemplatesCategory', 'budgetTemplatesCategory.accounts'],
      populateWhere: PopulateHint.INFER,
    },
  );
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }

  const budgetIncomes = await DI.em.find(BudgetTemplateIncome, { budgetKey: { budgetKey } }, { orderBy: { budgetTemplateIncomeKey: 'asc' } });

  const budgetTemplates = budget.budgetTemplatesCategory.getItems();
  if (!budgetTemplates.length) {
    next(new NotFoundError('Budget templates not found')); return;
  }
  const accounts = budgetTemplates.flatMap((template) => template.accounts.getItems());

  const { budgetAmount, completeness } = await getCategoriesDataForBudget(accounts, budgetTemplates, tenant.tenantKey, user.appuserKey, budget);

  return res.json({
    budget: {
      accounts: budget.budgetTemplatesCategory[0]!.accounts.getItems().map((account) => ({
        accountKey: account.accountKey,
        accountName: accountNameOrNull(account.accountName),
      })),
      budgetKey: budget.budgetKey,
      categories: budgetAmount,
      currencyCode: budget.currencyKey.code,
      description: budget.description,
      incomes: budgetIncomes,
      name: budget.name,
      visibility: budgetVisibilityOf(budget),
      year: budget.budgetTemplatesCategory[0]!.year,
    },
    completeness,
  });
}

export async function removeCategoryFromBudget(req: Request, res: Response, next: NextFunction) {
  const {
    params: { budgetKey, categoryKey },
    query: { deletePreviousMonths },
  } = await zParse(removeCategoryFromBudgetRequestSchema, req);

  // Verify budget ownership
  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }

  // Verify category exists and user has access (system or user-owned)
  const category = await DI.em.findOne(Category, {
    categoryKey,
    deletedAt: undefined,
  });
  if (!category) {
    next(new NotFoundError('Category not found')); return;
  }

  // Get all child categories
  const childCategories = await DI.em.find(Category, {
    deletedAt: undefined,
    parentCategory: { categoryKey },
  });

  // Collect all category keys to delete (parent + children)
  const categoryKeysToDelete = [categoryKey, ...childCategories.map((c) => c.categoryKey)];

  // Build filter for deletion: the budget month today is in, which the budget's start day decides.
  const { month: currentMonth, year: currentYear } = budgetMonthOf(budget, new Date());

  // If not deleting previous months, only delete from current month onwards (safer default)
  const deleteFilter = !deletePreviousMonths
    ? {
        $or: [
          { year: { $gt: currentYear } }, // Future years
          { month: { $gte: currentMonth }, year: currentYear }, // Current year, current month onwards
        ],
        budgetKey: budget,
        categoryKey: { categoryKey: { $in: categoryKeysToDelete } },
      }
    : {
        budgetKey: budget,
        categoryKey: { categoryKey: { $in: categoryKeysToDelete } },
      };

  // Delete BudgetTemplateCategory entries based on filter
  const budgetTemplateCategoriesToDelete = await DI.em.find(BudgetTemplateCategory, deleteFilter);

  await DI.em.remove(budgetTemplateCategoriesToDelete).flush();

  return res.sendStatus(StatusCodes.OK);
}

/**
 * The budget's account picker. The accounts change from the current budget month on; the months
 * before it keep the accounts they counted, so their spending and what they roll over stay as they
 * were. A closed account can stay selected where it already counts, but is never added.
 */
export async function updateBudgetAccounts(req: Request, res: Response, next: NextFunction) {
  const { appuserKey, tenantKey } = authedContext(req);
  const {
    body: { accountKeys },
    params: { budgetKey },
  } = await zParse(updateBudgetAccountsRequestSchema, req);

  // Only accounts visible to this authenticated tenant/user may be assigned. Keep this
  // query intentionally narrow so a missing result has the same generic error whether the
  // key is unknown, belongs to another tenant, or is another household member's private key.
  const accounts = await DI.em.find(Account, {
    ...visibleAccountWhere(appuserKey),
    accountKey: { $in: accountKeys },
    deletedAt: undefined,
    tenantKey: { tenantKey },
  });
  if (accounts.length !== accountKeys.length) {
    next(new BadRequestError("One or more accounts don't exist or you don't own them")); return;
  }

  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  if (linksPrivateAccountToHouseholdBudget(budget, accounts)) {
    next(new BadRequestError(PRIVATE_ACCOUNT_ON_HOUSEHOLD_BUDGET)); return;
  }

  const updated = await DI.em.transactional(async (em) => {
    // Take the pivot write lock before reading collections: a repair must not fill an empty
    // collection between the read and the ORM diff that replaces these links.
    await em.execute('lock table "budget_template_category_accounts" in row exclusive mode');
    const current = budgetMonthOf(budget, new Date());
    const budgetTemplateCategories = await em.find(
      BudgetTemplateCategory,
      {
        $or: [{ month: { $gte: current.month }, year: current.year }, { year: { $gt: current.year } }],
        budgetKey: budget,
      },
      { populate: ['accounts'], refresh: true },
    );
    if (budgetTemplateCategories.length === 0) {
      next(new BadRequestError('The budget has no months from the current one on')); return false;
    }

    const counted = new Set(budgetTemplateCategories.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)));
    if (accounts.some((account) => account.closed && !counted.has(account.accountKey))) {
      next(new BadRequestError("One or more accounts don't exist or you don't own them")); return false;
    }

    for (const budgetTemplateCategory of budgetTemplateCategories) {
      const linked = budgetTemplateCategory.accounts.getItems();
      budgetTemplateCategory.accounts.remove(linked.filter((account) => !accountKeys.includes(account.accountKey)));
      budgetTemplateCategory.accounts.add(accounts.filter((account) => !linked.some((a) => a.accountKey === account.accountKey)));
    }
    await em.flush();
    return true;
  });
  if (updated) return res.sendStatus(StatusCodes.OK);
  return;
}

/** A move and the month page must measure the same visible accounts, rates, days and carry. */
export async function moveBudgetAmount(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const { body, params: { budgetKey, month, year } } = await zParse(moveBudgetAmountRequestSchema, req);
  const { amount, source, target } = body;
  if (source.categoryKey === target.categoryKey) throw new BadRequestError('Choose two different categories');

  await DI.em.transactional(async em => {
    // Serialize moves before loading either snapshot. Lock the two plans in a consistent
    // order as well so a concurrent single-category edit cannot slip between read and write.
    const budget = await em.findOne(Budget, { budgetKey, deletedAt: undefined }, { lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!budget) throw new NotFoundError('Budget not found');
    const rows = await em.find(BudgetTemplateCategory, {
      budgetKey: budget, categoryKey: { categoryKey: { $in: [source.categoryKey, target.categoryKey] } }, month, year,
    }, { lockMode: LockMode.PESSIMISTIC_WRITE, orderBy: { categoryKey: 'asc' } });
    const from = rows.find(row => row.categoryKey.categoryKey === source.categoryKey);
    const to = rows.find(row => row.categoryKey.categoryKey === target.categoryKey);
    if (!from || !to) throw new NotFoundError('Budget category not found');
    if (from.recurrency !== Recurrency.MONTHLY || to.recurrency !== Recurrency.MONTHLY) {
      throw new BadRequestError('Both plans must be monthly');
    }
    await em.populate(budget, ['currencyKey', 'budgetTemplatesCategory.accounts']);
    const currency = budget.currencyKey.code;
    const templates = budget.budgetTemplatesCategory.getItems().filter(row => row.month === month && row.year === year);
    const { budgetAmount, completeness, rolloverComplete } = await readBudgetMonth(budget, templates, {
      month, tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey, year,
    });
    if (currency !== body.currencyCode || budget.periodStartDay !== body.periodStartDay || !completeness.isComplete || !rolloverComplete) {
      throw new ConflictError('Budget figures changed or are incomplete');
    }
    const balance = (snapshot: typeof source) => {
      const row = budgetAmount.find(line => line.child_category_name != null && line.category_key === snapshot.categoryKey);
      if (!row || !big(row.category_budgeted_amount).eq(snapshot.planned) || !big(row.category_amount).eq(snapshot.spent)
        || !big(row.category_rolled_over).eq(snapshot.rolledOver) || !big(row.category_adjustment).eq(snapshot.adjustment)) throw new ConflictError('Budget figures changed');
      return subtractMoney(row.category_available, row.category_amount);
    };
    const left = balance(source);
    const over = balance(target);
    const decimals = currencyDecimals(currency);
    if (!big(amount).round(decimals).eq(amount) || amount > left || amount > source.planned ||
      target.spent <= 0 || zeroIfUnshown(over, currency) >= 0 || addMoney(target.planned, amount) > MAX_BUDGET_CATEGORY_AMOUNT) {
      throw new BadRequestError('Amount cannot be moved between these plans');
    }
    from.amountBudgeted = subtractMoney(source.planned, amount);
    to.amountBudgeted = addMoney(target.planned, amount);
    await em.flush();
  });
  return res.sendStatus(StatusCodes.OK);
}

export async function updateBudgetCategory(req: Request, res: Response) {
  const { tenant, user } = authedContext(req);
  const {
    body: { adjustment, amount, applyToFollowingMonths, recurrency, removeAdjustments, rolloverEnabled },
    params: { budgetKey, categoryKey, month, year },
  } = await zParse(updateBudgetCategoryAmountRequestSchema, req);

  await DI.em.transactional(async (em) => {
    // Lock the budget, as a move does, so two edits never judge an adjustment on each other's old figures.
    const budget = await em.findOne(Budget, { budgetKey, deletedAt: undefined }, { lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!budget) throw new NotFoundError('Budget not found');

    // "Following months" are every stored month after this one, into later years too.
    const rows = await em.find(BudgetTemplateCategory, {
      budgetKey: budget,
      categoryKey: { categoryKey },
      ...(applyToFollowingMonths
        ? { $or: [{ month: { $gte: month }, year }, { year: { $gt: year } }] }
        : { month, year }),
    });
    const edited = rows.find((row) => row.year === year && row.month === month);
    if (!edited) throw new NotFoundError('Budget template category not found');

    const before = ownFigures(edited);
    for (const row of rows) {
      if (amount !== undefined) row.amountBudgeted = amount;
      if (recurrency !== undefined) row.recurrency = recurrency;
      if (rolloverEnabled !== undefined) row.rolloverEnabled = rolloverEnabled;
    }
    await em.populate(budget, ['currencyKey']);
    applyAdjustment(budget, edited, rows, { adjustment, removeAdjustments });
    await em.flush();

    if (!adjustment || adjustment > 0) return;
    await em.populate(budget, ['budgetTemplatesCategory.accounts']);
    await assertAdjustmentCovered(em, budget, edited, before, { tenantKey: tenant.tenantKey, viewerAppuserKey: user.appuserKey });
  });

  return res.sendStatus(StatusCodes.OK);
}

export async function updateBudgetTemplateAccounts(req: Request, res: Response, next: NextFunction) {
  const { appuserKey, tenantKey } = authedContext(req);
  const {
    body: { accountKeys },
    params: { budgetKey, budgetTemplateCategoryKey },
  } = await zParse(updateBudgetTemplateRequestSchema, req);

  // Match updateBudgetAccounts: assignment must be limited to active accounts visible to
  // this authenticated tenant/user, without disclosing why an account key was not found.
  const accounts = await DI.em.find(Account, {
    ...visibleAccountWhere(appuserKey),
    accountKey: { $in: accountKeys },
    closed: false,
    deletedAt: undefined,
    tenantKey: { tenantKey },
  });
  if (accounts.length !== accountKeys.length) {
    next(new BadRequestError("One or more accounts don't exist or you don't own them")); return;
  }

  const budget = await DI.em.findOne(Budget, {
    budgetKey,
    deletedAt: undefined,
  });
  if (!budget) {
    next(new NotFoundError('Budget not found')); return;
  }
  if (linksPrivateAccountToHouseholdBudget(budget, accounts)) {
    next(new BadRequestError(PRIVATE_ACCOUNT_ON_HOUSEHOLD_BUDGET)); return;
  }

  const updated = await DI.em.transactional(async (em) => {
    // Take the pivot write lock before reading collections: a repair must not fill an empty
    // collection between the read and the ORM diff that replaces these links.
    await em.execute('lock table "budget_template_category_accounts" in row exclusive mode');
    const budgetTemplateCategory = await em.findOne(
      BudgetTemplateCategory,
      {
        budgetKey: budget,
        budgetTemplateCategoryKey,
      },
      { populate: ['accounts'], refresh: true },
    );
    if (!budgetTemplateCategory) {
      next(new NotFoundError('Budget template category not found')); return false;
    }
    if (accounts.length === 0 && (await monthLinksAccounts(em, budget, budgetTemplateCategory))) {
      next(new BadRequestError(ROW_WITHOUT_ACCOUNTS)); return false;
    }
    const currentBudgetTemplateCategoryAccounts = budgetTemplateCategory.accounts.getItems();
    const accountsToRemove = currentBudgetTemplateCategoryAccounts.filter(
      (account) => !accountKeys.includes(account.accountKey),
    );
    budgetTemplateCategory.accounts.remove(accountsToRemove);

    const newAccountsToAdd = accounts.filter(
      (account) => !currentBudgetTemplateCategoryAccounts.some((a) => a.accountKey === account.accountKey),
    );
    budgetTemplateCategory.accounts.add(newAccountsToAdd);
    await em.persist(budgetTemplateCategory).flush();
    return true;
  });
  if (updated) return res.sendStatus(StatusCodes.OK);
  return;
}

async function readBudgetMonth(
  budget: Budget,
  currentMonthBudgetTemplates: BudgetTemplateCategory[],
  scope: { month: number; tenantKey: number; viewerAppuserKey: number; year: number },
) {
  const accounts = currentMonthBudgetTemplates.flatMap((template) => template.accounts.getItems());
  const spendingInput = {
    accountKeys: accounts.map((account) => account.accountKey),
    currency: budget.currencyKey,
    period: 'monthly' as const,
    periodStartDay: budget.periodStartDay,
    templateKeys: currentMonthBudgetTemplates.map((template) => template.budgetTemplateCategoryKey),
    tenantKey: scope.tenantKey,
    viewerAppuserKey: scope.viewerAppuserKey,
  };
  const { categories, completeness } = await getBudgetSpending(spendingInput);
  const { categories: budgetAmount, rolloverComplete } = await monthWithRollover(budget, categories, scope);

  return { budgetAmount, completeness, rolloverComplete };
}

const PRIVATE_ACCOUNT_ON_HOUSEHOLD_BUDGET = 'A private account can only be linked to a personal budget';
const ROW_WITHOUT_ACCOUNTS = 'A budget row needs at least one account while the other rows of its month link some';

/**
 * Whether another row of `row`'s budget month links an account. Budget alerts need every row of a
 * month to link its accounts (`budget_account_unavailable` in `tenant-budget-eligibility.ts`), so a
 * row can be left without accounts only in a month whose rows link none (a budget without accounts).
 * The links are read whole, as `budgetMonthAccounts` reads them: the request's privacy filter would
 * hide a partner's private account linked to the row's month.
 */
async function monthLinksAccounts(em: EntityManager, budget: Budget, row: BudgetTemplateCategory): Promise<boolean> {
  const siblings = await em.find(
    BudgetTemplateCategory,
    {
      budgetKey: { budgetKey: budget.budgetKey, tenantKey: budget.tenantKey },
      budgetTemplateCategoryKey: { $ne: row.budgetTemplateCategoryKey },
      month: row.month,
      year: row.year,
    },
    { filters: { [TENANT_FILTER]: false }, populate: ['accounts'] },
  );
  return siblings.some((sibling) => sibling.accounts.length > 0);
}

/**
 * The accounts a new row of the budget links in each month: those its month's rows already link,
 * so adding a category changes no month's accounts (and alerts, which need every row of a budget
 * to link its accounts, stay on). A month with no rows yet takes the budget's latest month's
 * accounts, less any closed or deleted since.
 *
 * The links are read whole, as a new year copies December's (`budget-year.service.ts`): the
 * request's privacy filter would hide a partner's private account and drop its link. The budget
 * itself was found through that filter, and the rows are read within its household.
 */
async function budgetMonthAccounts(budget: Budget): Promise<(year: number, month: number) => Account[]> {
  const rows = await DI.em.find(
    BudgetTemplateCategory,
    { budgetKey: { budgetKey: budget.budgetKey, tenantKey: budget.tenantKey } },
    { filters: { [TENANT_FILTER]: false }, orderBy: [{ year: QueryOrder.DESC }, { month: QueryOrder.DESC }], populate: ['accounts'] },
  );
  const byMonth = new Map<string, Map<number, Account>>();
  for (const row of rows) {
    const accounts = byMonth.get(`${row.year}-${row.month}`) ?? new Map<number, Account>();
    for (const account of row.accounts.getItems()) accounts.set(account.accountKey, account);
    byMonth.set(`${row.year}-${row.month}`, accounts);
  }
  const latest = rows[0] ? [...(byMonth.get(`${rows[0].year}-${rows[0].month}`)?.values() ?? [])].filter((account) => !account.closed && account.deletedAt == null) : [];
  return (year, month) => {
    const accounts = byMonth.get(`${year}-${month}`);
    return accounts ? [...accounts.values()] : latest;
  };
}

/**
 * A household budget is shared with the whole household, so it links shared accounts only; a
 * personal budget may also link its owner's private accounts (the only private ones its owner can
 * name: the account query above already refuses another member's).
 */
async function getCategoriesDataForBudget(
  accounts: Account[],
  budgetTemplates: BudgetTemplateCategory[],
  tenantKey: number,
  viewerAppuserKey: number,
  budget: Budget & { currencyKey: Currency },
) {
  const { categories: budgetAmount, completeness } = await getBudgetSpending({
    accountKeys: accounts.map((account) => account.accountKey),
    currency: budget.currencyKey,
    period: 'annual',
    periodStartDay: budget.periodStartDay,
    templateKeys: budgetTemplates.map((template) => template.budgetTemplateCategoryKey),
    tenantKey,
    viewerAppuserKey,
  });
  return { budgetAmount, completeness };
}

function linksPrivateAccountToHouseholdBudget(budget: Budget, accounts: Account[]): boolean {
  return budgetVisibilityOf(budget) === 'household' && accounts.some((account) => account.isPrivate);
}

/**
 * A budget month's spending rows with each category's rollover added (`category_rolled_over`,
 * `category_available`, ...), and whether every carried amount rests on complete spending. `budget`
 * has all its rows populated, with their accounts.
 */
async function monthWithRollover(
  budget: Budget,
  categories: BudgetSpendingCategory[],
  scope: { month: number; tenantKey: number; viewerAppuserKey: number; year: number },
) {
  const rows = rolloverRowsOf(budget.budgetTemplatesCategory.getItems());
  const rollover = await getMonthRollover({ ...scope, carryOverspend: budget.rolloverCarriesOverspend, currency: budget.currencyKey, periodStartDay: budget.periodStartDay, rows });
  return {
    categories: withRollover(categories, rollover),
    rolloverComplete: [...rollover.values()].every((category) => !category.rolledOverIncomplete),
  };
}

/**
 * Lazily start a year the budget does not have yet, from the December before: this year (should
 * the yearly extension have missed it) or next year. Earlier and later years are left alone.
 */
async function extendBudgetIntoYear(budgetKey: number, tenantKey: number, year: number) {
  const currentYear = new Date().getFullYear();
  if (year < currentYear || year > currentYear + 1) return;
  await ensureBudgetYear(DI.em, { budgetKey, tenantKey, year });
}
