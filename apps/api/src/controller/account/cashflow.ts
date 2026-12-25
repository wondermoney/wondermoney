import { currencyDecimals } from '@wondermoney/shared';
import type { Request, Response } from 'express';

import { dashboardScope, transactionScopeSql } from '@service/transaction/transaction-scope';
import { getTransactionTotals } from '@service/transaction/transaction-totals';
import { toNumber } from '@utils/money';
import { savingsRateNumber } from '@utils/savings-rate';
import { getAccountsCashflowRequestSchema } from '@validators/account';
import { zParse } from '@validators/parser';

import { DI } from '../../app.js';

/**
 * The household's cash flow by month in the viewer's currency, from the first day the viewer picked
 * (a bank booking counts from that calendar day). A month is of the viewer's calendar: a bank
 * booking is in the month of its own date, a card payment in the month of its instant in
 * `timezone` (UTC without one). With `groupBy=day` it is one entry per day with a transaction, on
 * the same calendar. The response names its `groupBy`: a server from before it answers by month
 * whatever was asked, and an app that draws days must be able to tell.
 *
 * Summed by the same query as the transaction list's total (`transaction-totals.ts`): a partner's
 * rows are converted at the rate of their date, a row settled in the viewer's currency is read at
 * its settlement amount, and a sum with no rate is left out and counted in `completeness`, never
 * added at 1.
 */
export async function getAccountsCashflow(req: Request, res: Response) {
  const {
    query: { fromDate, groupBy, memberKeys, timezone, toDate },
  } = await zParse(getAccountsCashflowRequestSchema, req);

  if (!req.user || !req.tenant) throw new Error('User not found');
  const viewer = req.user;
  if (!viewer.currencyKey.code) await DI.em.populate(viewer, ['currencyKey']);
  const tenantKey = req.tenant.tenantKey;

  // `memberKeys`: one member's part of the month, or Shared (`member-attribution.ts`).
  const scope = dashboardScope({ dateRange: { from: fromDate, timeZone: timezone, to: toDate }, members: memberKeys, tenantKey, viewerAppuserKey: viewer.appuserKey });
  const { completeness, periods } = await getTransactionTotals(DI.em, {
    currency: { code: viewer.currencyKey.code, currencyKey: viewer.currencyKey.currencyKey },
    groupBy: { timeZone: timezone, unit: groupBy },
    lines: { spendingOnly: true },
    rows: transactionScopeSql('t', scope),
    tenantKey,
  });

  const decimals = currencyDecimals(viewer.currencyKey.code);
  const cashflow = [...periods.entries()].map(([period, total]) => {
    const income = toNumber(total.moneyIn, decimals);
    const expenses = toNumber(total.moneyOut, decimals);
    return {
      amount: toNumber(total.amount, decimals),
      date: `${groupBy === 'day' ? period : `${period}-01`}T00:00:00.000Z`,
      expenses,
      income,
      // The same rate the cash-flow report and the monthly email state.
      savingsRate: savingsRateNumber(income, expenses),
    };
  });
  return res.json({ cashflow, completeness, groupBy });
}
