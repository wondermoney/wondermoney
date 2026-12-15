import type { Request, Response } from 'express';

import { authedContext } from '@middleware/authed-context';
import { type BalanceSeriesScope, getBalanceSeries } from '@service/account/balance-series.service';
import { getAccountBalanceSeriesRequestSchema, getBalanceSeriesRequestSchema } from '@validators/account';
import { zParse } from '@validators/parser';

import { DI } from '../../app.js';

/**
 * `GET /v1/account/balance-series?fromDate&toDate&timezone[&accountKeys]`
 *
 * The household's balance on each day of the period, in the viewer's currency, for the Balance
 * growth chart: every account the viewer can see (narrowed by `accountKeys`), today's point on the
 * accounts list's balances. `completeness` counts the accounts no rate converts, which are left out.
 * The rule is in `balance-series.service.ts`.
 */
export async function getBalanceSeriesController(req: Request, res: Response) {
  const {
    query: { accountKeys, fromDate, timezone, toDate },
  } = await zParse(getBalanceSeriesRequestSchema, req);
  return res.json(await balanceSeries(req, 'all-accounts', { accountKeys, fromDate, timezone, toDate }));
}

/** `GET /v1/account/:accountId/balance-series`: one account's line; 404 for an account the viewer cannot see. */
export async function getAccountBalanceSeriesController(req: Request, res: Response) {
  const {
    params: { accountId },
    query: { fromDate, timezone, toDate },
  } = await zParse(getAccountBalanceSeriesRequestSchema, req);
  return res.json(await balanceSeries(req, { accountKey: accountId }, { fromDate, timezone, toDate }));
}

function balanceSeries(req: Request, scope: BalanceSeriesScope, query: { accountKeys?: number[]; fromDate?: Date; timezone?: string; toDate?: Date }) {
  const { appuserKey, tenantKey } = authedContext(req);
  return getBalanceSeries(DI.em, {
    accountKeys: query.accountKeys,
    fromDate: query.fromDate,
    scope,
    tenantKey,
    timeZone: query.timezone,
    toDate: query.toDate,
    viewerAppuserKey: appuserKey,
  });
}
