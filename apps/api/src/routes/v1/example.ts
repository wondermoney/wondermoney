import express from 'express';

import { getTransactions } from '@controller/account';
import { getBudgetsFull } from '@controller/budget';
import { getExampleHousehold } from '@controller/example';
import { getNetWorth } from '@controller/net-worth';
import { getAggregateDashboard, getPortfoliosHoldings } from '@controller/portfolio';
import { getNetWorthHistoryReport } from '@controller/reports';
import { refuseOutsideExample } from '@middleware/example-household';

const router = express.Router();

/*
 * Everything the example screens read, and all that can be read of the example household. Each is
 * the handler of the normal route of the same path. A route belongs here only when an example
 * screen shows it and it changes nothing, sends nothing and calls no paid service.
 */
router.get('/', getExampleHousehold);
router.get('/account/transaction', getTransactions);
router.get('/budget/full', getBudgetsFull);
router.get('/net-worth', getNetWorth);
router.get('/portfolio/dashboard', getAggregateDashboard);
router.get('/portfolio/holdings', getPortfoliosHoldings);
router.get('/reports/net-worth-history', getNetWorthHistoryReport);

router.use(refuseOutsideExample);

export default router;
