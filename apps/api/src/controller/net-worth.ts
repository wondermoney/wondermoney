import { fromZonedTime } from 'date-fns-tz';
import type { Request, Response } from 'express';

import netWorthService from '@service/net-worth/net-worth.service';
import { netWorthHistoryQuerySchema, netWorthQuerySchema } from '@validators/net-worth';
import { zParse } from '@validators/parser';

export async function getNetWorth(req: Request, res: Response) {
  if (!req.user) {
    throw new Error('User not found');
  }
  const { query: { member, timezone } } = await zParse(netWorthQuerySchema, req);
  const summary = await netWorthService.getNetWorth(req.user, { members: member, timeZone: timezone });
  return res.json(summary);
}

export async function getNetWorthHistory(req: Request, res: Response) {
  if (!req.user) throw new Error('User not found');
  const { query: { granularity, member, months, timezone, toDate } } = await zParse(netWorthHistoryQuerySchema, req);
  // Months before the first account would count as a net worth of zero, and its opening balance as a gain.
  const summary = await netWorthService.getNetWorthHistory(req.user, { granularity, members: member, months, startAtFirstItem: true, timeZone: timezone, toDate: toDate ? fromZonedTime(`${toDate}T00:00:00`, timezone ?? 'UTC') : undefined });
  return res.json(summary);
}
