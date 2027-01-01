import express from 'express';

import {
  assignGoalMoney,
  createGoal,
  deleteGoal,
  deleteGoalAccount,
  deleteGoalTransactionFunding,
  fundGoalTransaction,
  getAvailableToAssign,
  getGoal,
  getGoalActivity,
  getGoalDebtStrategy,
  getGoalLeftToPay,
  linkGoalAccount,
  listGoals,
  moveGoalMoneyOut,
  restoreGoal,
  updateGoal,
} from '@controller/goal';
import { savedOnce } from '@middleware/request-key';
import { fundedTransactionStillWritable } from '@middleware/request-key-access';

const router = express.Router();

router.get('/', listGoals);
router.post('/', savedOnce(), createGoal);
router.get('/available-to-assign', getAvailableToAssign);
router.get('/debt-strategy', getGoalDebtStrategy);
router.get('/left-to-pay', getGoalLeftToPay);
router.get('/:goalKey/activity', getGoalActivity);
// The goal's page names its linked accounts, so a repeat reads the goal again instead of keeping it.
router.post('/:goalKey/assign', savedOnce({ repeatWith: getGoal }), assignGoalMoney);
router.post('/:goalKey/move-out', savedOnce({ repeatWith: getGoal }), moveGoalMoneyOut);
router.post('/:goalKey/fund-transaction', savedOnce({ stillAllowed: fundedTransactionStillWritable }), fundGoalTransaction);
router.delete('/:goalKey/fund-transaction/:fundingKey', deleteGoalTransactionFunding);
router.post('/:goalKey/accounts', linkGoalAccount);
router.delete('/:goalKey/accounts/:accountKey', deleteGoalAccount);
router.get('/:goalKey', getGoal);
router.patch('/:goalKey', updateGoal);
router.delete('/:goalKey', deleteGoal);
router.post('/:goalKey/restore', restoreGoal);

export default router;
