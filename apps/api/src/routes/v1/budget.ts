import express from 'express';

import {
  addBudgetCategory,
  addBudgetIncomes,
  createBudget,
  deleteBudget,
  deleteBudgetCategory,
  editBudget,
  editBudgetIncome,
  getBudget,
  getBudgetAccounts,
  getBudgetForecast,
  getBudgets,
  getBudgetsFull,
  getBudgetSuggestions,
  getBudgetTemplateByYear,
  getBudgetTemplateByYearAndMonth,
  getBudgetTemplateByYearUntilMonth,
  moveBudgetAmount,
  removeBudgetIncome,
  removeCategoryFromBudget,
  updateBudgetAccounts,
  updateBudgetCategory,
  updateBudgetTemplateAccounts,
} from '@controller/budget';
import { savedOnce } from '@middleware/request-key';
import { budgetStillVisible } from '@middleware/request-key-access';

const router = express.Router();

router.get('/', getBudgets);
router.get('/full', getBudgetsFull);
router.get('/:budgetKey', getBudget);
router.get('/:budgetKey/accounts', getBudgetAccounts);
router.get('/:budgetKey/forecast', getBudgetForecast);
router.get('/:budgetKey/suggestions', getBudgetSuggestions);
router.get('/:budgetKey/:year/:month', getBudgetTemplateByYearAndMonth);
router.get('/:budgetKey/:year', getBudgetTemplateByYear);
router.get('/:budgetKey/:year/until/:month', getBudgetTemplateByYearUntilMonth);
router.post('/:budgetKey/:year/:month/move', savedOnce({ stillAllowed: budgetStillVisible }), moveBudgetAmount);
router.post('/:budgetKey/category', addBudgetCategory);
router.post('/:budgetKey/incomes', savedOnce({ stillAllowed: budgetStillVisible }), addBudgetIncomes);
router.patch('/:budgetKey/incomes/:incomeKey', editBudgetIncome);
router.delete('/:budgetKey/incomes/:incomeKey', removeBudgetIncome);
router.delete('/:budgetKey/category/:categoryKey', removeCategoryFromBudget);
router.patch('/:budgetKey/accounts', updateBudgetAccounts);
router.patch('/:budgetKey/:budgetTemplateCategoryKey', updateBudgetTemplateAccounts);
router.patch('/:budgetKey/:year/:month/:categoryKey', updateBudgetCategory);
router.delete('/:budgetKey/:year/:month/:categoryKey', deleteBudgetCategory);
router.post('/', savedOnce(), createBudget);
router.patch('/:budgetKey', editBudget);
router.delete('/:budgetKey', deleteBudget);

export default router;
